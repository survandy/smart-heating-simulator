import type {
  Room,
  RoomId,
  HeatPumpState,
  WeatherPoint,
  DecisionFrame,
  DecisionReason,
} from '@hc/shared';
import { ThermalModel } from './ThermalModel.js';
import { HeatPumpModel } from './HeatPumpModel.js';

export type EngineConfig = {
  safetyMarginMinutes: number;
  minRuntimeMinutes: number;
  minOffTimeMinutes: number;
  comfortBandC: number;
  forecastHorizonH: number;
  /** @deprecated No longer used for control (thermostat mirrors NaiveController). Kept for YAML compatibility. */
  passiveSimHorizonH?: number;
  /** @deprecated No longer used for control. Kept for YAML compatibility. */
  minUsefulRuntimeMinutes?: number;
  evaluationIntervalMinutes: number;
  dhwCycleDurationMinutes: number;
  dhwLookaheadHours: number;
  dhwIntervalHours: number;
};

export class DecisionEngine {
  private lastDhwCycleEndAt: Date | null = null;

  constructor(
    private readonly thermalModel: ThermalModel,
    private readonly config: EngineConfig,
    private readonly heatPumpModel?: HeatPumpModel,
  ) {}

  setLastDhwCycleEnd(time: Date): void {
    this.lastDhwCycleEndAt = time;
  }

  private checkCompressorProtection(pump: HeatPumpState, now: Date): boolean {
    if (pump.running) {
      if (pump.lastStartedAt === null) return false;
      const runtimeMs = now.getTime() - pump.lastStartedAt.getTime();
      const runtimeMinutes = runtimeMs / 60_000;
      return runtimeMinutes < this.config.minRuntimeMinutes;
    }
    if (pump.lastStoppedAt === null) return false;
    const offTimeMs = now.getTime() - pump.lastStoppedAt.getTime();
    const offTimeMinutes = offTimeMs / 60_000;
    return offTimeMinutes < this.config.minOffTimeMinutes;
  }

  /**
   * Thermostat logic mirrors NaiveController (symmetric comfort band).
   * No forecast-based early START/STOP — only dynamic flow is handled elsewhere (ForecastAwareController).
   */
  evaluate(
    rooms: Room[],
    pump: HeatPumpState,
    _forecast: WeatherPoint[],
    now: Date,
  ): DecisionFrame {
    void _forecast;
    const h = this.config.forecastHorizonH;
    const band = this.config.comfortBandC;

    if (this.checkCompressorProtection(pump, now)) {
      return makeFrame(now, 'HOLD', 'COMPRESSOR_PROTECTION', h, {}, {
        explanation: pump.running
          ? `Minimum runtime of ${this.config.minRuntimeMinutes} min not yet met.`
          : `Minimum off-time of ${this.config.minOffTimeMinutes} min not yet met.`,
        energySavingEstimateKWh: 0,
      });
    }

    if (pump.running) {
      const allWarmEnough = rooms.every((r) => r.currentTempC >= r.targetTempC + band);
      if (allWarmEnough) {
        return makeFrame(now, 'STOP', 'ALL_COMFORTABLE', h, {}, {
          explanation: `All rooms at or above target+${band}°C. Stopping pump.`,
          energySavingEstimateKWh: 0,
        });
      }
      return makeFrame(now, 'HOLD', 'ALL_COMFORTABLE', h, {}, {
        explanation: 'Pump is running; comfort band not yet satisfied for stop.',
        energySavingEstimateKWh: 0,
      });
    }

    const allAboveTarget = rooms.every((r) => r.currentTempC >= r.targetTempC);
    if (allAboveTarget) {
      return {
        action: 'HOLD',
        reason: 'ALL_COMFORTABLE',
        explanation: 'All rooms at or above target temperature',
        leadTimeRequiredMinutes: 0,
        forecastHorizonH: 0,
        energySavingEstimateKWh: 0,
        predictedRoomTempsAtOccupancy: {},
        timestamp: now,
      };
    }

    const anyRoomCold = rooms.some((r) => r.currentTempC < r.targetTempC - band);
    if (anyRoomCold) {
      return makeFrame(now, 'START', 'PREHEAT_REQUIRED', h, {}, {
        explanation: 'One or more rooms are below the target comfort band. Starting pump.',
        energySavingEstimateKWh: 0,
      });
    }

    return makeFrame(now, 'HOLD', 'ALL_COMFORTABLE', h, {}, {
      explanation: 'All rooms comfortable. Holding.',
      energySavingEstimateKWh: 0,
    });
  }
}

function makeFrame(
  now: Date,
  action: DecisionFrame['action'],
  reason: DecisionReason,
  forecastHorizonH: number,
  predictedRoomTempsAtOccupancy: Partial<Record<RoomId, number>>,
  extras: { explanation: string; energySavingEstimateKWh: number; leadTimeRequiredMinutes?: number },
): DecisionFrame {
  return {
    timestamp: now,
    action,
    reason,
    explanation: extras.explanation,
    forecastHorizonH,
    predictedRoomTempsAtOccupancy,
    leadTimeRequiredMinutes: extras.leadTimeRequiredMinutes ?? 0,
    energySavingEstimateKWh: extras.energySavingEstimateKWh,
  };
}

export { makeFrame };
