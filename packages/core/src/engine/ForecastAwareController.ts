import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
import type {
  HeatPumpState,
  HeatingCommand,
  Room,
  RoomId,
  ThermalBatteryControlMeta,
  WeatherPoint,
} from '@hc/shared';
import { estimateThermalBattery } from '../thermal/thermalBattery.js';
import { HeatPumpModel } from './HeatPumpModel.js';
import { ThermalModel } from './ThermalModel.js';

/** YAML `nightSetback` — flow/setback targets only; thermostat hysteresis uses raw room targets. */
export type NightSetbackConfig = {
  enabled: boolean;
  startHour: number;
  endHour: number;
  offsetC: number;
  warmupMinutes: number;
  applyToRooms?: RoomId[];
  excludeRooms?: RoomId[];
};

/** Subset of engine / thermostat settings — mirrors NaiveController timing for START/STOP. */
export type HeatingConfig = {
  comfortBandC: number;
  /** Compressor min runtime (min); default 10 — same as NaiveController. */
  minRuntimeMinutes?: number;
  /** Min off-time (min); default 5 — same as NaiveController. */
  minOffTimeMinutes?: number;
  nightSetback?: NightSetbackConfig;
};

const UNDERFLOOR_UA_PER_M2 = 5.0; // W/m²K typical underfloor
const MIN_FLOW_CLAMP_C = 25;
const MAX_FLOW_CLAMP_C = 42;

/** Require coast-to-min ≥ next cheap offset + buffer before widening expensive-hour start band. */
const DEFER_COAST_SAFETY_BUFFER_MIN = 30;
/** Cheap-hour early START only if sufficiently above min comfort. */
const PREHEAT_MIN_SAFE_MARGIN_C = 1.25;
/** Cheap-hour early START only if enough passive headroom remains. */
const PREHEAT_MIN_HEADROOM_C = 0.75;
/** Solar low-flow coast only when storage level and margin are adequate. */
const SOLAR_COAST_MIN_STORAGE_LEVEL = 0.32;
const SOLAR_COAST_MIN_SAFE_MARGIN_C = 1.0;

type ForecastStrategy = 'WARMING' | 'STABLE_COLD' | 'PRE_HEAT' | 'SOLAR_COAST';

function average(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/**
 * Forecast- and weather-compensation–aware flow targets with {@link HeatingCommand} output.
 * `thermalModel` is injected for future passive/lookahead logic; not used in this version.
 */
export class ForecastAwareController {
  constructor(
    private readonly heatPumpModel: HeatPumpModel,
    private readonly thermalModel: ThermalModel,
    private readonly config: HeatingConfig,
  ) {}

  /**
   * Minimum flow temperature (°C) to maintain room targets vs outdoor,
   * from a simplified heat balance: Q ≈ Σ UA×(T_target−T_out), flow ≈ T_out + Q/UA_floor.
   */
  private calcOptimalFlowTemp(
    outdoorTempC: number,
    _targetRoomTempC: number,
    rooms: Room[],
  ): number {
    const totalHeatLoss = rooms.reduce(
      (sum, r) => sum + r.uaCoefficient * (r.targetTempC - outdoorTempC),
      0,
    );
    const totalFloorUA = rooms.reduce(
      (sum, r) => sum + r.floorAreaM2 * UNDERFLOOR_UA_PER_M2,
      0,
    );
    const minFlow =
      totalFloorUA > 0 ? outdoorTempC + totalHeatLoss / totalFloorUA : outdoorTempC + 35;

    // At -10°C outdoor, minimum practical flow is 32°C for underfloor
    // At 0°C outdoor, minimum is 28°C
    // At +10°C outdoor, minimum is 25°C
    const outdoorBasedMin = Math.max(25, Math.round(28 - outdoorTempC * 0.3));
    return Math.max(outdoorBasedMin, Math.min(MAX_FLOW_CLAMP_C, Math.round(minFlow)));
  }

  private detectForecastStrategy(forecast: WeatherPoint[], _now: Date): ForecastStrategy {
    const slice4 = forecast.slice(0, 4);

    const currentTemp = forecast[0]?.outdoorTempC ?? 0;
    const avg6h = average(slice4.map((p) => p.outdoorTempC));
    const solarNext4h = average(slice4.map((p) => p.solarIrradianceWm2));

    if (solarNext4h > 150 && currentTemp > 0) return 'SOLAR_COAST';
    if (avg6h > currentTemp + 4) return 'WARMING';
    if (avg6h < currentTemp - 4) return 'PRE_HEAT';
    return 'STABLE_COLD';
  }

  /**
   * Lowered flow targets during night setback; `{}` during warmup window before `endHour` or when disabled.
   * Warmup: last `warmupMinutes` before `endHour`:00 (e.g. end 6, 90 min → 04:30–06:00).
   */
  private calcNightSetback(rooms: Room[], now: Date): Partial<Record<RoomId, number>> {
    const cfg = this.config.nightSetback;
    if (cfg === undefined || !cfg.enabled) return {};

    const nowMin = now.getHours() * 60 + now.getMinutes();
    const endMin = cfg.endHour * 60;
    let warmupStartMin = endMin - cfg.warmupMinutes;
    while (warmupStartMin < 0) warmupStartMin += 24 * 60;

    const inWarmup =
      warmupStartMin < endMin
        ? nowMin >= warmupStartMin && nowMin < endMin
        : nowMin >= warmupStartMin || nowMin < endMin;

    const startMin = cfg.startHour * 60;
    // Evening: from startHour; morning-after-midnight: before warmup but still before endHour (not daytime).
    const inSetback =
      !inWarmup &&
      (nowMin >= startMin || (nowMin < warmupStartMin && nowMin < endMin));

    if (!inSetback) return {};

    const applyList = cfg.applyToRooms;
    const useAllowList = applyList !== undefined && applyList.length > 0;

    const result: Partial<Record<RoomId, number>> = {};
    for (const room of rooms) {
      if (cfg.excludeRooms?.includes(room.id)) continue;
      if (useAllowList && !applyList.includes(room.id)) continue;
      result[room.id] = room.targetTempC - cfg.offsetC;
    }
    return result;
  }

  private resolveCommandStrategy(
    forecastStrategy: ForecastStrategy,
    _now: Date,
    nightSetback: Partial<Record<RoomId, number>>,
  ): HeatingCommand['strategy'] {
    void _now;
    if (Object.keys(nightSetback).length > 0) return 'NIGHT_SETBACK';
    return forecastStrategy;
  }

  private buildExplanation(
    strategy: HeatingCommand['strategy'],
    targetFlowTemp: number,
    estimatedCOP: number,
    outdoorTemp: number,
  ): string {
    return (
      `strategy=${strategy} flow=${targetFlowTemp}°C COP≈${estimatedCOP.toFixed(2)} ` +
      `outdoor=${outdoorTemp.toFixed(1)}°C`
    );
  }

  private buildThermalMeta(
    battery: ReturnType<typeof estimateThermalBattery>,
    minutesToCheap: number | null,
    flags: Pick<
      ThermalBatteryControlMeta,
      | 'priceDeferWideningApplied'
      | 'priceCheapAggressionApplied'
      | 'solarCoastFlowSuppressed'
      | 'thermalCoastDeferBlocked'
    >,
  ): ThermalBatteryControlMeta {
    return {
      minutesToNextCheapWindow: minutesToCheap,
      estimatedCoastMinutes: battery.estimatedCoastMinutes,
      timeToLowerComfortBoundMinutes: battery.timeToLowerComfortBoundMinutes,
      thermalHeadroomC: battery.thermalHeadroomC,
      safePreheatMarginC: battery.safePreheatMarginC,
      thermalStorageLevelNormalized: battery.thermalStorageLevelNormalized,
      ...flags,
    };
  }

  evaluate(
    rooms: Room[],
    pump: HeatPumpState,
    forecast: WeatherPoint[],
    now: Date,
    prices?: PricePoint[],
  ): HeatingCommand {
    const minRuntime = this.config.minRuntimeMinutes ?? 10;
    const minOff = this.config.minOffTimeMinutes ?? 5;
    const nowMs = now.getTime();

    const forecastStrategy = this.detectForecastStrategy(forecast, now);
    const nightSetback = this.calcNightSetback(rooms, now);
    const outdoorTemp = forecast[0]?.outdoorTempC ?? 0;
    const month = now.getMonth();

    const effectiveRooms: Room[] = rooms.map((r) => ({
      ...r,
      targetTempC: nightSetback[r.id] ?? r.targetTempC,
    }));

    const battery = estimateThermalBattery({
      rooms: effectiveRooms,
      outdoorTempC: outdoorTemp,
    });

    const currentPrice =
      prices !== undefined && prices.length > 0 ? nordPoolProvider.getPriceAt(prices, now) : null;
    const minutesToCheap =
      prices !== undefined && prices.length > 0
        ? nordPoolProvider.minutesUntilNextCheapHour(prices, now)
        : null;

    let solarCoastFlowSuppressed = false;
    let flowStrategy: ForecastStrategy = forecastStrategy;
    if (forecastStrategy === 'SOLAR_COAST') {
      const lowBuffer =
        battery.thermalStorageLevelNormalized < SOLAR_COAST_MIN_STORAGE_LEVEL ||
        battery.safePreheatMarginC < SOLAR_COAST_MIN_SAFE_MARGIN_C;
      if (lowBuffer) {
        solarCoastFlowSuppressed = true;
        flowStrategy = 'STABLE_COLD';
      }
    }

    let targetFlowTemp: number;

    switch (flowStrategy) {
      case 'WARMING':
        targetFlowTemp = this.calcOptimalFlowTemp(outdoorTemp, 21, effectiveRooms);
        targetFlowTemp = Math.max(MIN_FLOW_CLAMP_C, targetFlowTemp - 2);
        break;

      case 'PRE_HEAT': {
        const avg6hTemp = average(forecast.slice(0, 4).map((p) => p.outdoorTempC));
        targetFlowTemp = this.calcOptimalFlowTemp(avg6hTemp, 22, effectiveRooms);
        targetFlowTemp = Math.min(MAX_FLOW_CLAMP_C, targetFlowTemp + 2);
        break;
      }

      case 'SOLAR_COAST':
        targetFlowTemp = 28;
        break;

      case 'STABLE_COLD':
        targetFlowTemp = this.calcOptimalFlowTemp(outdoorTemp, 21, effectiveRooms);
        break;
    }

    const commandStrategy = this.resolveCommandStrategy(forecastStrategy, now, nightSetback);
    let priceMeta: Pick<HeatingCommand, 'currentPriceEurKwh' | 'isPriceCheap' | 'isPriceExpensive'> | undefined;

    if (currentPrice) {
      priceMeta = {
        currentPriceEurKwh: currentPrice.priceEurKwh,
        isPriceCheap: currentPrice.isCheap,
        isPriceExpensive: currentPrice.isExpensive,
      };
    }

    let priceDeferWideningApplied = false;
    let thermalCoastDeferBlocked = false;
    if (currentPrice?.isExpensive) {
      if (minutesToCheap === null) {
        thermalCoastDeferBlocked = true;
      } else {
        const coastOk =
          battery.timeToLowerComfortBoundMinutes >= minutesToCheap + DEFER_COAST_SAFETY_BUFFER_MIN;
        if (coastOk) {
          priceDeferWideningApplied = true;
        } else {
          thermalCoastDeferBlocked = true;
        }
      }
    }

    let priceCheapAggressionApplied = false;
    if (currentPrice?.isCheap) {
      if (
        battery.safePreheatMarginC >= PREHEAT_MIN_SAFE_MARGIN_C &&
        battery.thermalHeadroomC >= PREHEAT_MIN_HEADROOM_C
      ) {
        priceCheapAggressionApplied = true;
      }
    }

    /** Price shifts START threshold only; STOP always at target+1.5°C (baseline v2.0). */
    const stopBand = 1.5;
    let startBand = 1.0;
    if (currentPrice?.isCheap) {
      startBand = priceCheapAggressionApplied ? 0.5 : 1.0;
    } else if (currentPrice?.isExpensive) {
      startBand = priceDeferWideningApplied ? 2.0 : 1.0;
    }

    const thermalMeta = this.buildThermalMeta(battery, minutesToCheap, {
      priceDeferWideningApplied,
      priceCheapAggressionApplied,
      solarCoastFlowSuppressed,
      thermalCoastDeferBlocked,
    });

    const sourceTemp = this.heatPumpModel.getSourceTemp(month);
    const estimatedCOP = this.heatPumpModel.calcCOP(sourceTemp, targetFlowTemp);

    const base = (): Omit<HeatingCommand, 'action' | 'reason' | 'explanation'> => ({
      flowTempC: targetFlowTemp,
      roomTargets: nightSetback,
      strategy: commandStrategy,
      forecastHorizonH: 24,
      estimatedCOP,
      estimatedSavingVsNaive: ((estimatedCOP - 3.0) / 3.0) * 100,
      thermalBatteryControlMeta: thermalMeta,
      ...priceMeta,
    });

    // Compressor protection (same as NaiveController — before hysteresis).
    if (pump.running && pump.lastStartedAt !== null) {
      const runtimeMinutes = (nowMs - pump.lastStartedAt.getTime()) / 60_000;
      if (runtimeMinutes < minRuntime) {
        return {
          ...base(),
          action: 'HOLD',
          reason: 'COMPRESSOR_PROTECTION',
          explanation: `Minimum runtime ${minRuntime} min not yet met (${runtimeMinutes.toFixed(1)} min elapsed).`,
        };
      }
    }

    if (!pump.running && pump.lastStoppedAt !== null) {
      const minutesSinceStop = (nowMs - pump.lastStoppedAt.getTime()) / 60_000;
      if (minutesSinceStop < minOff) {
        return {
          ...base(),
          action: 'HOLD',
          reason: 'COMPRESSOR_PROTECTION',
          explanation: `Minimum off-time ${minOff} min not yet met (${minutesSinceStop.toFixed(1)} min since stop).`,
        };
      }
    }

    const anyRoomCold = rooms.some((r) => r.currentTempC < r.targetTempC - startBand);
    const allRoomsWarm = rooms.every((r) => r.currentTempC > r.targetTempC + stopBand);

    const shouldStart = anyRoomCold;

    const action: HeatingCommand['action'] = pump.running
      ? allRoomsWarm
        ? 'STOP'
        : 'HOLD'
      : shouldStart
        ? 'START'
        : 'HOLD';

    const stratLine = this.buildExplanation(commandStrategy, targetFlowTemp, estimatedCOP, outdoorTemp);
    const gatingNotes: string[] = [];
    if (priceDeferWideningApplied) {
      gatingNotes.push(
        `defer OK (coast ${battery.timeToLowerComfortBoundMinutes.toFixed(0)}min ≥ cheap+${DEFER_COAST_SAFETY_BUFFER_MIN}min)`,
      );
    }
    if (thermalCoastDeferBlocked && currentPrice?.isExpensive) {
      gatingNotes.push(
        `defer blocked (coast ${battery.timeToLowerComfortBoundMinutes.toFixed(0)}min vs cheap in ${minutesToCheap ?? 'n/a'}min)`,
      );
    }
    if (currentPrice?.isCheap && priceCheapAggressionApplied) {
      gatingNotes.push('cheap early-START OK (margin/headroom)');
    }
    if (currentPrice?.isCheap && !priceCheapAggressionApplied) {
      gatingNotes.push('cheap early-START blocked (margin/headroom)');
    }
    if (solarCoastFlowSuppressed) {
      gatingNotes.push('solar coast flow → stable (low thermal buffer)');
    }
    const gatingSuffix = gatingNotes.length > 0 ? ` [${gatingNotes.join('; ')}]` : '';

    const explanation =
      action === 'START'
        ? `Room(s) below target−${startBand}°C. ${stratLine}${gatingSuffix}`
        : action === 'STOP'
          ? `All rooms above target+${stopBand}°C. ${stratLine}${gatingSuffix}`
          : `${stratLine}${gatingSuffix}`;

    return {
      ...base(),
      action,
      reason: action === 'START' ? 'PREHEAT_REQUIRED' : 'ALL_COMFORTABLE',
      explanation,
    };
  }
}
