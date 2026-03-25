import type { PricePoint } from '@hc/forecast';
import { NordPoolProvider, nordPoolProvider } from '@hc/forecast';
import type {
  ComparisonReport,
  ComparisonSimTrackResult,
  DhwStepDiagnostics,
  Room,
  RoomId,
  HeatPumpState,
  WeatherPoint,
  OccupancySlot,
} from '@hc/shared';
import type { ThermalModel } from './ThermalModel.js';
import type { HeatPumpModel } from './HeatPumpModel.js';
import type { ControlDecision, HeatingControlPolicy } from '../control/types.js';
import { estimateThermalBattery, mergeThermalBatteryIntoDiagnostics } from '../thermal/thermalBattery.js';
import { filterForecastFromSimTime, weatherPointTimeMs } from '../time/simulationTime.js';
import type { DhwScenarioAttachment } from '../dhw/types.js';
import { decideNaiveDhw } from '../dhw/naiveDhwDecision.js';
import { decidePriceAwareDhw } from '../dhw/priceAwareDhwHeuristic.js';
import { drawCoolingAtMinute } from '../dhw/dhwDrawProfile.js';
import { stepDhwTank } from '../dhw/DhwTankModel.js';

/** Naive / Salus comparison track: fixed flow, COP from cop table at this flow (°C). */
const COMPARISON_NAIVE_FLOW_TEMP_C = 40;

// ── ComparisonEngine ──────────────────────────────────────────────────────────

export class ComparisonEngine {
  constructor(
    private readonly thermalModel: ThermalModel,
    private readonly heatPumpModel: HeatPumpModel,
    private readonly baselinePolicy: HeatingControlPolicy,
    private readonly smartPolicy: HeatingControlPolicy,
    private readonly config: { locationLabel: string; dhw?: DhwScenarioAttachment },
  ) {}

  // ── Private helpers ─────────────────────────────────────────────────────────

  private deepCloneRooms(rooms: Room[]): Room[] {
    return JSON.parse(JSON.stringify(rooms)) as Room[];
  }

  private pumpEventWithObservability(
    simTime: Date,
    action: 'START' | 'STOP',
    legacyReason: string,
    legacyExplanation: string,
    decision: ControlDecision,
    thermalCtx: { rooms: Room[]; outdoorTempC: number },
  ): ComparisonSimTrackResult['pumpEvents'][number] {
    const battery = estimateThermalBattery({
      rooms: thermalCtx.rooms,
      outdoorTempC: thermalCtx.outdoorTempC,
    });
    const diagnostics = mergeThermalBatteryIntoDiagnostics(decision.diagnostics, battery);
    return {
      simTime,
      action,
      reason: legacyReason,
      explanation: legacyExplanation,
      decisionKind: decision.decisionKind,
      insightTags: decision.insightTags,
      diagnostics,
    };
  }

  private interpolateWeather(forecast: WeatherPoint[], targetTime: Date): WeatherPoint {
    if (forecast.length === 0) {
      return {
        timestamp: targetTime,
        outdoorTempC: 0,
        windSpeedKph: 0,
        cloudCoverPercent: 50,
        precipitationMm: 0,
        solarIrradianceWm2: 0,
      };
    }

    const ts = targetTime.getTime();
    const first = forecast[0];
    const last = forecast[forecast.length - 1];

    if (ts <= weatherPointTimeMs(first)) return first;
    if (ts >= weatherPointTimeMs(last)) return last;

    for (let i = 0; i < forecast.length - 1; i++) {
      const a = forecast[i];
      const b = forecast[i + 1];
      const tA = weatherPointTimeMs(a);
      const tB = weatherPointTimeMs(b);
      if (ts >= tA && ts <= tB) {
        const span = tB - tA;
        const t = span === 0 ? 0 : (ts - tA) / span;
        const lerp = (x: number, y: number) => x + (y - x) * t;
        return {
          timestamp: new Date(tA + (tB - tA) * t),
          outdoorTempC: lerp(a.outdoorTempC, b.outdoorTempC),
          windSpeedKph: lerp(a.windSpeedKph, b.windSpeedKph),
          cloudCoverPercent: lerp(a.cloudCoverPercent, b.cloudCoverPercent),
          precipitationMm: lerp(a.precipitationMm, b.precipitationMm),
          solarIrradianceWm2: lerp(a.solarIrradianceWm2, b.solarIrradianceWm2),
        };
      }
    }

    return last;
  }

  private initPumpState(): HeatPumpState {
    return {
      running: false,
      outputKW: 0,
      currentCOP: 0,
      outdoorTempC: 0,
      runtimeTodayMinutes: 0,
      cycleCount: 0,
      lastStartedAt: null,
      lastStoppedAt: null,
    };
  }

  private isOccupied(room: Room, time: Date): boolean {
    const dayOfWeek = time.getDay();
    const hh = time.getHours();
    const mm = time.getMinutes();
    const totalMin = hh * 60 + mm;

    return (room.occupancySchedule as OccupancySlot[]).some((slot) => {
      if (!slot.daysOfWeek.includes(dayOfWeek)) return false;
      const start = slot.startHH * 60 + slot.startMM;
      const end = slot.endHH * 60 + slot.endMM;
      if (slot.isOvernight) {
        return totalMin >= start || totalMin < end;
      }
      return totalMin >= start && totalMin < end;
    });
  }

  private makeEmptyTrack(dhwEnabled: boolean): ComparisonSimTrackResult {
    const base: ComparisonSimTrackResult = {
      pumpRuntimeMinutes: 0,
      energyConsumedKWh: 0,
      energyProducedKWh: 0,
      cycleCount: 0,
      comfortViolationMinutes: 0,
      roomTempTrajectory: [],
      pumpEvents: [],
      totalCostEur: 0,
      avgPriceEurKwh: 0,
    };
    if (dhwEnabled) {
      base.dhwComfortViolationMinutes = 0;
      base.dhwHeatingRuntimeMinutes = 0;
      base.dhwEnergyConsumedKWh = 0;
      base.dhwHeatingExpensiveHourKWh = 0;
      base.dhwTempEndC = 0;
      base.dhwTotalCostEur = 0;
      base.dhwDeferredDueToCheapWindowCount = 0;
      base.dhwForcedDueToLowReserveCount = 0;
    }
    return base;
  }

  private accumulateDhwEnergyAndComfort(
    track: ComparisonSimTrackResult,
    tank: DhwScenarioAttachment['tank'],
    dtMinutes: number,
    dtHours: number,
    heating: boolean,
    tempAfterStep: number,
    priceEurKwh: number,
    hourIsExpensive: boolean,
  ): void {
    if (tempAfterStep < tank.minTempC) {
      track.dhwComfortViolationMinutes = (track.dhwComfortViolationMinutes ?? 0) + dtMinutes;
    }
    if (!heating) return;
    track.dhwHeatingRuntimeMinutes = (track.dhwHeatingRuntimeMinutes ?? 0) + dtMinutes;
    const kwh = tank.heatingPowerKW * dtHours;
    track.dhwEnergyConsumedKWh = (track.dhwEnergyConsumedKWh ?? 0) + kwh;
    track.dhwTotalCostEur = (track.dhwTotalCostEur ?? 0) + kwh * priceEurKwh;
    track.energyConsumedKWh += kwh;
    track.totalCostEur += kwh * priceEurKwh;
    if (hourIsExpensive) {
      track.dhwHeatingExpensiveHourKWh = (track.dhwHeatingExpensiveHourKWh ?? 0) + kwh;
    }
  }

  // ── Main comparison loop ────────────────────────────────────────────────────

  async runComparison(
    currentRooms: Room[],
    forecast: WeatherPoint[],
    startTime: Date,
    horizonHours: number,
    prices: PricePoint[] = [],
    dtMinutes: number = 15,
  ): Promise<ComparisonReport> {
    const dtSeconds = dtMinutes * 60;
    const steps = Math.floor((horizonHours * 60) / dtMinutes);
    const startMs = startTime.getTime();
    const simEndInclusive = new Date(startMs + horizonHours * 3600 * 1000);
    const simEndMs = simEndInclusive.getTime();

    const simSlice = prices.filter((p) => {
      const t = p.timestamp.getTime();
      return t >= startMs && t <= simEndMs;
    });

    let simPrices: PricePoint[] = [];
    if (simSlice.length > 0) {
      const { cheap, expensive } = NordPoolProvider.calcThresholds(simSlice);
      simPrices = simSlice.map((p) => ({
        ...p,
        isCheap: p.priceEurKwh <= cheap,
        isExpensive: p.priceEurKwh >= expensive,
      }));
    }

    const avgFallbackPrice =
      simPrices.length > 0
        ? simPrices.reduce((s, p) => s + p.priceEurKwh, 0) / simPrices.length
        : 0;

    console.log('[SIM START]', JSON.stringify({
      startTime: startTime.toISOString(),
      horizonHours,
      steps,
      initialTemps: currentRooms.map((r) => ({ id: r.id, temp: r.currentTempC.toFixed(1) })),
      forecastPoints: forecast.length,
      firstForecast: forecast[0]?.outdoorTempC,
      lastForecast: forecast[forecast.length - 1]?.outdoorTempC,
    }));

    const naiveRooms = this.deepCloneRooms(currentRooms);
    const smartRooms = this.deepCloneRooms(currentRooms);
    let naivePump = this.initPumpState();
    let smartPump = this.initPumpState();

    const dhwCfg = this.config.dhw;
    const dhwOn = dhwCfg !== undefined;
    const initialDhwTempC = dhwOn ? (dhwCfg.initialTempC ?? dhwCfg.tank.targetTempC) : 0;
    let naiveDhwTempC = initialDhwTempC;
    let smartDhwTempC = initialDhwTempC;

    const naiveResult = this.makeEmptyTrack(dhwOn);
    const smartResult = this.makeEmptyTrack(dhwOn);

    // Track COP / flow while pump is running (for report averages)
    let naiveCopSum = 0;
    let naiveCopCount = 0;
    let naiveFlowSum = 0;
    let naiveFlowCount = 0;
    let smartCopSum = 0;
    let smartCopCount = 0;
    let smartFlowSum = 0;
    let smartFlowCount = 0;

    for (let i = 0; i < steps; i++) {
      const simTime = new Date(startTime.getTime() + i * dtMinutes * 60_000);
      const weather = this.interpolateWeather(forecast, simTime);
      const month = simTime.getMonth();
      const dtHours = dtMinutes / 60;

      const currentPrice =
        simPrices.length > 0 ? nordPoolProvider.getPriceAt(simPrices, simTime) : null;
      const priceEurKwh = currentPrice?.priceEurKwh ?? avgFallbackPrice;

      // ── Naive track ───────────────────────────────────────────────────────

      const naiveDecision = this.baselinePolicy.evaluate({
        now: simTime,
        rooms: naiveRooms,
        pump: naivePump,
        weatherForecast: forecast,
      });
      const naiveAction = naiveDecision.action;

      // Naive = Salus: fixed flow 40 °C; electricity = heatOutput / COP(source, 40).
      const naiveFlowC = COMPARISON_NAIVE_FLOW_TEMP_C;

      if (naiveAction === 'START' && !naivePump.running) {
        naivePump.running = true;
        naivePump.lastStartedAt = simTime;
        naivePump.cycleCount++;
        naiveResult.pumpEvents.push(
          this.pumpEventWithObservability(simTime, 'START', 'THERMOSTAT', 'Room below target threshold', naiveDecision, {
            rooms: naiveRooms,
            outdoorTempC: weather.outdoorTempC,
          }),
        );
      }
      if (naiveAction === 'STOP' && naivePump.running) {
        naivePump.running = false;
        naivePump.lastStoppedAt = simTime;
        naiveResult.pumpEvents.push(
          this.pumpEventWithObservability(simTime, 'STOP', 'THERMOSTAT', 'All rooms at target', naiveDecision, {
            rooms: naiveRooms,
            outdoorTempC: weather.outdoorTempC,
          }),
        );
      }
      const naiveSourceC = this.heatPumpModel.getSourceTemp(month);
      let naiveCop = 0;
      let naiveOutputKW = 0;
      if (naivePump.running) {
        naiveCop = this.heatPumpModel.calcCOP(naiveSourceC, naiveFlowC);
        naiveOutputKW = this.heatPumpModel.calcOutputKW(naiveSourceC, naiveFlowC);
      }
      naivePump.outputKW = naiveOutputKW;
      naivePump.currentCOP = naiveCop;
      naivePump.outdoorTempC = weather.outdoorTempC;
      naivePump.flowTempC = naiveFlowC;

      if (naivePump.running && naiveCop > 0) {
        naiveCopSum += naiveCop;
        naiveCopCount++;
        naiveFlowSum += naiveFlowC;
        naiveFlowCount++;
      }

      const naiveTotalArea = naiveRooms.reduce((s, r) => s + r.floorAreaM2, 0);
      for (const room of naiveRooms) {
        const share = naivePump.running
          ? naivePump.outputKW * (room.floorAreaM2 / naiveTotalArea)
          : 0;
        const occupants = this.isOccupied(room, simTime) ? 1 : 0;
        room.currentTempC = this.thermalModel.stepRoom(
          room, share, weather.outdoorTempC, weather.solarIrradianceWm2, occupants, dtSeconds,
        );
      }

      if (naivePump.running) {
        naiveResult.pumpRuntimeMinutes += dtMinutes;
        if (naiveCop > 0) {
          const dtH = dtMinutes / 60;
          const naiveElectricityThisStep = (naivePump.outputKW / naiveCop) * dtH;
          naiveResult.energyConsumedKWh += naiveElectricityThisStep;
          naiveResult.energyProducedKWh += naivePump.outputKW * dtH;
          naiveResult.totalCostEur += naiveElectricityThisStep * priceEurKwh;
        }
      }
      if (naiveRooms.some((r) => r.currentTempC < r.minTempC)) {
        naiveResult.comfortViolationMinutes += dtMinutes;
      }

      let naiveDhwTrajectory: { dhwTempC?: number; dhwHeating?: boolean } = {};
      if (dhwOn && dhwCfg) {
        const drawCool = drawCoolingAtMinute(dhwCfg.drawProfile, simTime);
        const naiveDhwDecision = decideNaiveDhw(naiveDhwTempC, dhwCfg.tank);
        const naiveDhwHeat = naiveDhwDecision.heatingRequested;
        naiveDhwTempC = stepDhwTank({
          tempC: naiveDhwTempC,
          dtSeconds,
          heatingOn: naiveDhwHeat,
          tank: dhwCfg.tank,
          drawCoolingCPerHour: drawCool,
        });
        this.accumulateDhwEnergyAndComfort(
          naiveResult,
          dhwCfg.tank,
          dtMinutes,
          dtHours,
          naiveDhwHeat,
          naiveDhwTempC,
          priceEurKwh,
          currentPrice?.isExpensive === true,
        );
        if (naiveDhwDecision.deferredDueToCheapWindow) {
          naiveResult.dhwDeferredDueToCheapWindowCount =
            (naiveResult.dhwDeferredDueToCheapWindowCount ?? 0) + 1;
        }
        if (naiveDhwDecision.forcedDueToLowDhwReserve) {
          naiveResult.dhwForcedDueToLowReserveCount =
            (naiveResult.dhwForcedDueToLowReserveCount ?? 0) + 1;
        }
        naiveDhwTrajectory = { dhwTempC: naiveDhwTempC, dhwHeating: naiveDhwHeat };
      }

      naiveResult.roomTempTrajectory.push({
        simTime,
        temps: Object.fromEntries(naiveRooms.map((r) => [r.id, r.currentTempC])) as Record<RoomId, number>,
        pumpRunning: naivePump.running,
        ...naiveDhwTrajectory,
      });
      naivePump.runtimeTodayMinutes = naiveResult.pumpRuntimeMinutes;

      // ── Smart track ───────────────────────────────────────────────────────

      const remainingForecast = filterForecastFromSimTime(forecast, simTime, 30 * 60_000);
      const smartDecision = this.smartPolicy.evaluate({
        now: simTime,
        rooms: smartRooms,
        pump: smartPump,
        weatherForecast: remainingForecast,
        priceForecast: simPrices,
      });
      const smartFlowC = smartDecision.targetFlowTempC ?? COMPARISON_NAIVE_FLOW_TEMP_C;

      if (naiveAction === 'START') {
        console.log(
          '[COST CHECK]',
          'simTime:',
          simTime.toISOString().substring(11, 16),
          'price:',
          priceEurKwh.toFixed(4),
          'foundPrice:',
          currentPrice ? 'YES' : 'NO (fallback)',
          'naiveAction:',
          naiveAction,
          'smartAction:',
          smartDecision.action,
        );
      }

      if (smartDecision.action === 'START' && !smartPump.running) {
        smartPump.running = true;
        smartPump.lastStartedAt = simTime;
        smartPump.cycleCount++;
        smartResult.pumpEvents.push(
          this.pumpEventWithObservability(
            simTime,
            'START',
            smartDecision.reason,
            smartDecision.explanation,
            smartDecision,
            { rooms: smartRooms, outdoorTempC: weather.outdoorTempC },
          ),
        );
      }
      if (smartDecision.action === 'STOP' && smartPump.running) {
        smartPump.running = false;
        smartPump.lastStoppedAt = simTime;
        smartResult.pumpEvents.push(
          this.pumpEventWithObservability(
            simTime,
            'STOP',
            smartDecision.reason,
            smartDecision.explanation,
            smartDecision,
            { rooms: smartRooms, outdoorTempC: weather.outdoorTempC },
          ),
        );
      }

      const smartSourceC = this.heatPumpModel.getSourceTemp(month);
      let smartCop = 0;
      let smartOutputKW = 0;
      if (smartPump.running) {
        smartCop = this.heatPumpModel.calcCOP(smartSourceC, smartFlowC);
        smartOutputKW = this.heatPumpModel.calcOutputKW(smartSourceC, smartFlowC);
      }
      smartPump.outputKW = smartOutputKW;
      smartPump.currentCOP = smartCop;
      smartPump.outdoorTempC = weather.outdoorTempC;
      smartPump.flowTempC = smartFlowC;

      if (smartPump.running && smartCop > 0) {
        smartCopSum += smartCop;
        smartCopCount++;
        smartFlowSum += smartFlowC;
        smartFlowCount++;
      }

      const smartTotalArea = smartRooms.reduce((s, r) => s + r.floorAreaM2, 0);
      for (const room of smartRooms) {
        const share = smartPump.running
          ? smartPump.outputKW * (room.floorAreaM2 / smartTotalArea)
          : 0;
        const occupants = this.isOccupied(room, simTime) ? 1 : 0;
        room.currentTempC = this.thermalModel.stepRoom(
          room, share, weather.outdoorTempC, weather.solarIrradianceWm2, occupants, dtSeconds,
        );
      }

      if (smartPump.running) {
        smartResult.pumpRuntimeMinutes += dtMinutes;
        if (smartCop > 0) {
          const dtH = dtMinutes / 60;
          const smartElectricityThisStep = (smartPump.outputKW / smartCop) * dtH;
          smartResult.energyConsumedKWh += smartElectricityThisStep;
          smartResult.energyProducedKWh += smartPump.outputKW * dtH;
          smartResult.totalCostEur += smartElectricityThisStep * priceEurKwh;
        }
      }
      if (smartRooms.some((r) => r.currentTempC < r.minTempC)) {
        smartResult.comfortViolationMinutes += dtMinutes;
      }

      let smartDhwTrajectory: {
        dhwTempC?: number;
        dhwHeating?: boolean;
        dhw?: DhwStepDiagnostics;
      } = {};
      if (dhwOn && dhwCfg) {
        const drawCool = drawCoolingAtMinute(dhwCfg.drawProfile, simTime);
        const smartDhwBefore = smartDhwTempC;
        const smartDhwDecision = decidePriceAwareDhw({
          tempC: smartDhwBefore,
          tank: dhwCfg.tank,
          now: simTime,
          simPrices,
          drawProfile: dhwCfg.drawProfile,
        });
        const smartDhwHeat = smartDhwDecision.heatingRequested;
        smartDhwTempC = stepDhwTank({
          tempC: smartDhwBefore,
          dtSeconds,
          heatingOn: smartDhwHeat,
          tank: dhwCfg.tank,
          drawCoolingCPerHour: drawCool,
        });
        this.accumulateDhwEnergyAndComfort(
          smartResult,
          dhwCfg.tank,
          dtMinutes,
          dtHours,
          smartDhwHeat,
          smartDhwTempC,
          priceEurKwh,
          currentPrice?.isExpensive === true,
        );
        if (smartDhwDecision.deferredDueToCheapWindow) {
          smartResult.dhwDeferredDueToCheapWindowCount =
            (smartResult.dhwDeferredDueToCheapWindowCount ?? 0) + 1;
        }
        if (smartDhwDecision.forcedDueToLowDhwReserve) {
          smartResult.dhwForcedDueToLowReserveCount =
            (smartResult.dhwForcedDueToLowReserveCount ?? 0) + 1;
        }
        const dhwDiag: DhwStepDiagnostics = {
          dhwTempNow: smartDhwBefore,
          dhwHeatingRequested: smartDhwDecision.heatingRequested,
          dhwHeatingActive: smartDhwHeat,
          minutesToNextCheapWindow: smartDhwDecision.minutesToNextCheapWindow,
          deferredDueToCheapWindow: smartDhwDecision.deferredDueToCheapWindow,
          forcedDueToLowDhwReserve: smartDhwDecision.forcedDueToLowDhwReserve,
          dhwReserveMinutesEstimate: smartDhwDecision.dhwReserveMinutesEstimate,
          dhwEffectiveTargetTempC: smartDhwDecision.effectiveTargetTempC,
        };
        smartDhwTrajectory = { dhwTempC: smartDhwTempC, dhwHeating: smartDhwHeat, dhw: dhwDiag };
      }

      smartResult.roomTempTrajectory.push({
        simTime,
        temps: Object.fromEntries(smartRooms.map((r) => [r.id, r.currentTempC])) as Record<RoomId, number>,
        pumpRunning: smartPump.running,
        ...smartDhwTrajectory,
      });
      smartPump.runtimeTodayMinutes = smartResult.pumpRuntimeMinutes;
    }

    if (dhwOn) {
      naiveResult.dhwTempEndC = naiveDhwTempC;
      smartResult.dhwTempEndC = smartDhwTempC;
    }

    naiveResult.cycleCount = naivePump.cycleCount;
    smartResult.cycleCount = smartPump.cycleCount;

    const savedKWh = naiveResult.energyConsumedKWh - smartResult.energyConsumedKWh;
    const naiveAvgCycleDuration =
      naivePump.cycleCount > 0
        ? Number((naiveResult.pumpRuntimeMinutes / naivePump.cycleCount).toFixed(1))
        : null;
    const smartAvgCycleDuration =
      smartPump.cycleCount > 0
        ? Number((smartResult.pumpRuntimeMinutes / smartPump.cycleCount).toFixed(1))
        : null;

    const forecastTemps = forecast.map((p) => p.outdoorTempC);
    const avgNaiveCop = naiveCopCount > 0 ? naiveCopSum / naiveCopCount : 0;
    const avgSmartCop = smartCopCount > 0 ? smartCopSum / smartCopCount : 0;
    const avgNaiveFlowTemp = naiveFlowCount > 0 ? naiveFlowSum / naiveFlowCount : 0;
    const avgSmartFlowTemp = smartFlowCount > 0 ? smartFlowSum / smartFlowCount : 0;
    const copImprovement =
      avgNaiveCop > 0 ? ((avgSmartCop / avgNaiveCop) - 1) * 100 : 0;

    naiveResult.avgPriceEurKwh =
      naiveResult.energyConsumedKWh > 0
        ? naiveResult.totalCostEur / naiveResult.energyConsumedKWh
        : 0;
    smartResult.avgPriceEurKwh =
      smartResult.energyConsumedKWh > 0
        ? smartResult.totalCostEur / smartResult.energyConsumedKWh
        : 0;

    const savedEur = naiveResult.totalCostEur - smartResult.totalCostEur;
    const savedEurPct =
      naiveResult.totalCostEur > 0 ? (savedEur / naiveResult.totalCostEur) * 100 : 0;
    const pricesAvailable = simPrices.length > 0;

    const avgNaiveCopFromEnergy =
      naiveResult.energyConsumedKWh > 0
        ? (naiveResult.energyProducedKWh / naiveResult.energyConsumedKWh).toFixed(2)
        : 'n/a';
    const avgSmartCopFromEnergy =
      smartResult.energyConsumedKWh > 0
        ? (smartResult.energyProducedKWh / smartResult.energyConsumedKWh).toFixed(2)
        : 'n/a';

    console.log(
      '[SIM END]',
      JSON.stringify({
        naive: {
          runtime: naiveResult.pumpRuntimeMinutes,
          energy: naiveResult.energyConsumedKWh.toFixed(2),
          cycles: naivePump.cycleCount,
        },
        smart: {
          runtime: smartResult.pumpRuntimeMinutes,
          energy: smartResult.energyConsumedKWh.toFixed(2),
          cycles: smartPump.cycleCount,
        },
        naiveAvgCycleDuration,
        smartAvgCycleDuration,
        savedKWh: savedKWh.toFixed(2),
        avgSmartFlowTemp:
          smartFlowCount > 0 ? Number((smartFlowSum / smartFlowCount).toFixed(2)) : 0,
        avgNaiveCOP: avgNaiveCopFromEnergy,
        avgSmartCOP: avgSmartCopFromEnergy,
        naiveCostEur: naiveResult.totalCostEur.toFixed(4),
        smartCostEur: smartResult.totalCostEur.toFixed(4),
        savedEur: savedEur.toFixed(4),
        savedEurPct: savedEurPct.toFixed(2),
        pricesAvailable,
        avgPricePaidNaive: naiveResult.avgPriceEurKwh.toFixed(6),
        avgPricePaidSmart: smartResult.avgPriceEurKwh.toFixed(6),
      }),
    );

    return {
      generatedAt: simEndInclusive,
      horizonHours,
      locationLabel: this.config.locationLabel,
      forecastSummary: {
        minTempC: forecastTemps.length ? Math.min(...forecastTemps) : 0,
        maxTempC: forecastTemps.length ? Math.max(...forecastTemps) : 0,
        avgTempC: forecastTemps.length
          ? forecastTemps.reduce((a, b) => a + b, 0) / forecastTemps.length
          : 0,
      },
      naive: naiveResult,
      smart: smartResult,
      savedKWh,
      savedMinutes: naiveResult.pumpRuntimeMinutes - smartResult.pumpRuntimeMinutes,
      savedPercent: naiveResult.energyConsumedKWh > 0
        ? (savedKWh / naiveResult.energyConsumedKWh) * 100
        : 0,
      copAdvantage: avgSmartCop - avgNaiveCop,
      avgNaiveFlowTemp,
      avgSmartFlowTemp,
      avgNaiveCOP: avgNaiveCop,
      avgSmartCOP: avgSmartCop,
      copImprovement,
      savedEur,
      savedEurPct,
      pricesAvailable,
    };
  }
}
