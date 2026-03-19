import type {
  Room,
  RoomId,
  HeatPumpState,
  WeatherPoint,
  DecisionFrame,
  DecisionReason,
  DhwCycleEstimate,
} from '@hc/shared';
import { ThermalModel } from './ThermalModel.js';

export type EngineConfig = {
  safetyMarginMinutes: number;
  minRuntimeMinutes: number;
  minOffTimeMinutes: number;
  comfortBandC: number;
  forecastHorizonH: number;
  evaluationIntervalMinutes: number;
  dhwCycleDurationMinutes: number;
  dhwLookaheadHours: number;
  dhwIntervalHours: number;
};

type OccupancyWindow = {
  startTime: Date;
  rooms: RoomId[];
};

const WARMUP_FORECAST_WINDOW_H = 4;
const NO_OCCUPANCY_SOON_H = 2;
const NEXT_OCCUPANCY_HORIZON_H = 24;
// Outdoor temp must be within this margin of the coldest target to trigger warmup stop
const WARMUP_OUTDOOR_MARGIN_C = 5;

export class DecisionEngine {
  private lastDhwCycleEndAt: Date | null = null;

  constructor(
    private readonly thermalModel: ThermalModel,
    private readonly config: EngineConfig,
  ) {}

  // ── Public API ─────────────────────────────────────────────────────────────

  setLastDhwCycleEnd(time: Date): void {
    this.lastDhwCycleEndAt = time;
  }

  // ── Private methods ────────────────────────────────────────────────────────

  private checkCompressorProtection(pump: HeatPumpState, now: Date): boolean {
    if (pump.running) {
      if (pump.lastStartedAt === null) return false;
      const runtimeMs = now.getTime() - pump.lastStartedAt.getTime();
      const runtimeMinutes = runtimeMs / 60_000;
      return runtimeMinutes < this.config.minRuntimeMinutes;
    } else {
      if (pump.lastStoppedAt === null) return false;
      const offTimeMs = now.getTime() - pump.lastStoppedAt.getTime();
      const offTimeMinutes = offTimeMs / 60_000;
      return offTimeMinutes < this.config.minOffTimeMinutes;
    }
  }

  private findNextOccupancyWindow(rooms: Room[], now: Date): OccupancyWindow | null {
    const horizonMs = NEXT_OCCUPANCY_HORIZON_H * 3600_000;
    const cutoff = new Date(now.getTime() + horizonMs);

    type Candidate = { startTime: Date; roomId: RoomId };
    const candidates: Candidate[] = [];

    for (const room of rooms) {
      for (const slot of room.occupancySchedule) {
        // Check today and tomorrow to cover overnight and same-day slots
        for (const dayOffset of [0, 1]) {
          const base = startOfDay(now, dayOffset);
          const slotStart = new Date(
            base.getTime() + (slot.startHH * 60 + slot.startMM) * 60_000,
          );

          // The slot applies on this date only if the UTC day-of-week matches
          const dow = slotStart.getUTCDay(); // 0=Sun…6=Sat
          if (!slot.daysOfWeek.includes(dow)) continue;

          // For overnight slots, the start is on the trigger day; end crosses midnight
          if (slotStart > now && slotStart <= cutoff) {
            candidates.push({ startTime: slotStart, roomId: room.id });
          }
        }
      }
    }

    if (candidates.length === 0) return null;

    // Sort by nearest start time
    candidates.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

    const nearest = candidates[0].startTime;
    // Collect all rooms whose next occupancy starts at the same time (±1 min tolerance)
    const TOLERANCE_MS = 60_000;
    const roomIds = [
      ...new Set(
        candidates
          .filter((c) => c.startTime.getTime() - nearest.getTime() <= TOLERANCE_MS)
          .map((c) => c.roomId),
      ),
    ];

    return { startTime: nearest, rooms: roomIds };
  }

  private evaluateStopEarly(
    rooms: Room[],
    pump: HeatPumpState,
    forecast: WeatherPoint[],
    now: Date,
  ): DecisionFrame | null {
    if (!pump.running) return null;

    const horizon = this.config.forecastHorizonH;

    // ── Step 1: Passive simulation (pump off) ──────────────────────────────
    const passiveTrajectory = this.thermalModel.simulate({
      rooms,
      pumpRunning: false,
      pumpOutputKW: 0,
      forecast,
      startTime: now,
      horizonHours: horizon,
    });

    // ── Step 2: Do all rooms stay comfortable throughout? ──────────────────
    const comfortFloor = (room: Room) => room.targetTempC - this.config.comfortBandC;

    const passiveComfortable = rooms.every((room) =>
      passiveTrajectory.roomTemps[room.id].every(
        (temp) => temp >= comfortFloor(room),
      ),
    );

    // ── Step 3: Solar maintenance check ───────────────────────────────────
    const solarSufficient = this.thermalModel.willSolarMaintainComfort(rooms, forecast, horizon);

    // ── Predicted temps at next occupancy (for DecisionFrame metadata) ─────
    const nextOcc = this.findNextOccupancyWindow(rooms, now);
    const predictedRoomTempsAtOccupancy = predictTempsAtTime(
      passiveTrajectory,
      rooms,
      nextOcc?.startTime ?? new Date(now.getTime() + horizon * 3600_000),
      now,
    );

    // ── Condition A: WARMUP_FORECAST ───────────────────────────────────────
    // Avg outdoor temp over next 4h is warm enough that passive cooling won't hurt comfort
    const warmupWindowMs = WARMUP_FORECAST_WINDOW_H * 3600_000;
    const warmupForecastPoints = forecast.filter(
      (p) =>
        p.timestamp.getTime() >= now.getTime() &&
        p.timestamp.getTime() <= now.getTime() + warmupWindowMs,
    );

    if (warmupForecastPoints.length > 0) {
      const avgOutdoor =
        warmupForecastPoints.reduce((sum, p) => sum + p.outdoorTempC, 0) /
        warmupForecastPoints.length;

      const minTargetTempC = Math.min(...rooms.map((r) => r.targetTempC));

      if (avgOutdoor >= minTargetTempC - WARMUP_OUTDOOR_MARGIN_C && passiveComfortable) {
        return makeFrame(now, 'STOP', 'WARMUP_FORECAST', horizon, predictedRoomTempsAtOccupancy, {
          explanation:
            `Avg outdoor temp ${avgOutdoor.toFixed(1)}°C is near comfort target; ` +
            `passive simulation shows all rooms stay comfortable for ${horizon}h.`,
          energySavingEstimateKWh: estimateEnergySaving(pump, horizon),
        });
      }
    }

    // ── Condition B: SOLAR_GAIN_SUFFICIENT ────────────────────────────────
    if (solarSufficient) {
      return makeFrame(now, 'STOP', 'SOLAR_GAIN_SUFFICIENT', horizon, predictedRoomTempsAtOccupancy, {
        explanation: `Solar gain is sufficient to maintain all rooms above minTempC for ${horizon}h without the pump.`,
        energySavingEstimateKWh: estimateEnergySaving(pump, horizon),
      });
    }

    // ── Condition C: NO_OCCUPANCY_SOON ────────────────────────────────────
    const noOccupancySoon =
      nextOcc === null ||
      nextOcc.startTime.getTime() > now.getTime() + NO_OCCUPANCY_SOON_H * 3600_000;

    const allAtTarget = rooms.every(
      (r) => r.currentTempC >= r.targetTempC - this.config.comfortBandC,
    );

    if (noOccupancySoon && allAtTarget && passiveComfortable) {
      return makeFrame(now, 'STOP', 'NO_OCCUPANCY_SOON', horizon, predictedRoomTempsAtOccupancy, {
        explanation:
          `No occupancy expected in next ${NO_OCCUPANCY_SOON_H}h and all rooms are at target. ` +
          `Passive simulation shows comfort maintained.`,
        energySavingEstimateKWh: estimateEnergySaving(pump, horizon),
      });
    }

    return null;
  }

  private estimateNextDhwCycle(now: Date): DhwCycleEstimate | null {
    if (this.lastDhwCycleEndAt === null) return null;

    const estimatedStartTime = new Date(
      this.lastDhwCycleEndAt.getTime() +
        this.config.dhwIntervalHours * 3600_000,
    );
    const estimatedEndTime = new Date(
      estimatedStartTime.getTime() +
        this.config.dhwCycleDurationMinutes * 60_000,
    );

    const msUntilStart = estimatedStartTime.getTime() - now.getTime();
    if (msUntilStart > this.config.dhwLookaheadHours * 3600_000) return null;

    return {
      estimatedStartTime,
      estimatedEndTime,
      durationMinutes: this.config.dhwCycleDurationMinutes,
      overlapsWindow: false,
    };
  }

  private adjustLeadTimeForDhw(
    leadTimeMinutes: number,
    occupancyStart: Date,
    now: Date,
  ): { adjustedMinutes: number; dhwOverlap: boolean } {
    const cycle = this.estimateNextDhwCycle(now);
    if (cycle === null) {
      return { adjustedMinutes: leadTimeMinutes, dhwOverlap: false };
    }

    const preHeatStart = now;
    const preHeatEnd = occupancyStart;

    const overlaps =
      cycle.estimatedStartTime < preHeatEnd &&
      cycle.estimatedEndTime > preHeatStart;

    if (overlaps) {
      return {
        adjustedMinutes: leadTimeMinutes + cycle.durationMinutes,
        dhwOverlap: true,
      };
    }

    return { adjustedMinutes: leadTimeMinutes, dhwOverlap: false };
  }

  private evaluateStartEarly(
    rooms: Room[],
    pump: HeatPumpState,
    forecast: WeatherPoint[],
    now: Date,
  ): DecisionFrame {
    const horizon = this.config.forecastHorizonH;

    // Predicted temps using active simulation as baseline for the frame metadata
    const activeTrajectory = this.thermalModel.simulate({
      rooms,
      pumpRunning: true,
      pumpOutputKW: pump.outputKW,
      forecast,
      startTime: now,
      horizonHours: horizon,
    });

    const nextOcc = this.findNextOccupancyWindow(rooms, now);

    const predictedRoomTempsAtOccupancy = predictTempsAtTime(
      activeTrajectory,
      rooms,
      nextOcc?.startTime ?? new Date(now.getTime() + horizon * 3600_000),
      now,
    );

    // ── No upcoming occupancy — nothing to pre-heat for ────────────────────
    if (nextOcc === null) {
      return makeFrame(now, 'HOLD', 'ALL_COMFORTABLE', horizon, predictedRoomTempsAtOccupancy, {
        explanation: 'No occupancy scheduled in the next 24h. No pre-heat needed.',
        energySavingEstimateKWh: 0,
      });
    }

    const msUntilOccupancy = nextOcc.startTime.getTime() - now.getTime();
    const minutesUntilOccupancy = msUntilOccupancy / 60_000;

    // ── All rooms already at target — no heating required ──────────────────
    const allComfortable = rooms.every(
      (r) => r.currentTempC >= r.targetTempC - this.config.comfortBandC,
    );

    if (allComfortable) {
      return makeFrame(now, 'HOLD', 'ALL_COMFORTABLE', horizon, predictedRoomTempsAtOccupancy, {
        explanation: `All rooms within comfort band (±${this.config.comfortBandC}°C of target). No pre-heat required.`,
        energySavingEstimateKWh: 0,
      });
    }

    // ── Calculate required lead time from thermal model ────────────────────
    const rawLeadTimeMinutes = this.thermalModel.calcLeadTimeMinutes({
      rooms,
      pumpOutputKW: pump.outputKW,
      forecast,
      targetTime: nextOcc.startTime,
      direction: 'heat_up',
    });

    // Adjust for potential DHW cycle overlap during the pre-heat window
    const { adjustedMinutes, dhwOverlap } = this.adjustLeadTimeForDhw(
      rawLeadTimeMinutes,
      nextOcc.startTime,
      now,
    );

    const totalLeadTimeMinutes = adjustedMinutes + this.config.safetyMarginMinutes;

    // ── Should we start now? ───────────────────────────────────────────────
    if (totalLeadTimeMinutes >= minutesUntilOccupancy) {
      const dhwNote = dhwOverlap
        ? ` DHW priority overlap: +${this.config.dhwCycleDurationMinutes} min buffer added for concurrent DHW heating cycle.`
        : '';

      return makeFrame(now, 'START', 'PREHEAT_REQUIRED', horizon, predictedRoomTempsAtOccupancy, {
        explanation:
          `Occupancy in ${minutesUntilOccupancy.toFixed(0)} min. ` +
          `Lead time required: ${rawLeadTimeMinutes} min + ${this.config.safetyMarginMinutes} min safety margin.` +
          dhwNote,
        energySavingEstimateKWh: 0,
        leadTimeRequiredMinutes: adjustedMinutes,
      });
    }

    // ── Not yet time to start — hold ───────────────────────────────────────
    const minutesUntilStart = minutesUntilOccupancy - totalLeadTimeMinutes;

    return makeFrame(now, 'HOLD', 'OCCUPANCY_IMMINENT', horizon, predictedRoomTempsAtOccupancy, {
      explanation:
        `Occupancy in ${minutesUntilOccupancy.toFixed(0)} min. ` +
        `Start pump in ~${minutesUntilStart.toFixed(0)} min (lead time ${totalLeadTimeMinutes} min needed).`,
      energySavingEstimateKWh: 0,
      leadTimeRequiredMinutes: adjustedMinutes,
    });
  }

  // ── Public entry point ─────────────────────────────────────────────────────

  evaluate(
    rooms: Room[],
    pump: HeatPumpState,
    forecast: WeatherPoint[],
    now: Date,
  ): DecisionFrame {
    if (this.checkCompressorProtection(pump, now)) {
      return makeFrame(now, 'HOLD', 'COMPRESSOR_PROTECTION', this.config.forecastHorizonH, {}, {
        explanation: pump.running
          ? `Minimum runtime of ${this.config.minRuntimeMinutes} min not yet met.`
          : `Minimum off-time of ${this.config.minOffTimeMinutes} min not yet met.`,
        energySavingEstimateKWh: 0,
      });
    }

    if (pump.running) {
      const stopDecision = this.evaluateStopEarly(rooms, pump, forecast, now);
      if (stopDecision !== null) return stopDecision;

      return makeFrame(now, 'HOLD', 'ALL_COMFORTABLE', this.config.forecastHorizonH, {}, {
        explanation: 'Pump is running and all comfort conditions are met.',
        energySavingEstimateKWh: 0,
      });
    }

    return this.evaluateStartEarly(rooms, pump, forecast, now);
  }
}

// ── Module-level helpers ───────────────────────────────────────────────────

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

function estimateEnergySaving(pump: HeatPumpState, horizonH: number): number {
  // Electricity that would have been consumed if pump ran for the full horizon
  const cop = pump.currentCOP > 0 ? pump.currentCOP : 1;
  return (pump.outputKW / cop) * horizonH;
}

// UTC throughout so occupancy maths is timezone-agnostic in cloud/test environments.
// OccupancySlot HH:MM values are interpreted as UTC hours.
function startOfDay(ref: Date, dayOffset: number): Date {
  const d = new Date(ref);
  d.setUTCDate(d.getUTCDate() + dayOffset);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function predictTempsAtTime(
  trajectory: ReturnType<ThermalModel['simulate']>,
  rooms: Room[],
  targetTime: Date,
  simStart: Date,
): Partial<Record<RoomId, number>> {
  const result: Partial<Record<RoomId, number>> = {};

  for (const room of rooms) {
    const temps = trajectory.roomTemps[room.id];
    const timePoints = trajectory.timePoints;

    if (temps.length === 0) continue;

    // Find the trajectory point closest to targetTime
    let bestIdx = 0;
    let bestDiff = Math.abs(timePoints[0].getTime() - targetTime.getTime());

    for (let i = 1; i < timePoints.length; i++) {
      const diff = Math.abs(timePoints[i].getTime() - targetTime.getTime());
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    result[room.id] = temps[bestIdx];
  }

  // Suppress unused param warning — simStart used by callers for context
  void simStart;

  return result;
}

// Re-export for use by evaluate() in the next implementation step
export type { OccupancyWindow };
export { makeFrame, estimateEnergySaving };
