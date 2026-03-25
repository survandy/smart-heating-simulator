import type { DecisionDiagnosticsPayload, Room } from '@hc/shared';

/**
 * Passive room-temperature ceiling used in {@link ThermalModel.stepRoom}; same basis for headroom.
 * Analysis-only — control logic does not read this constant from here.
 */
export const ROOM_PASSIVE_CAP_OFFSET_C = 4.0;

const MAX_COAST_MINUTES = 7 * 24 * 60;
const EPS = 1e-9;

function capacitanceJPerK(room: Room): number {
  return room.thermalMassKJperC * 1000;
}

/**
 * First-order RC coast time for one room with no heat, no solar, no occupants:
 * T(t) − T_out = (T₀ − T_out) exp(−(UA/C)t).
 * Returns minutes until T reaches minTempC, or a large cap when the bound is not approachable by cooling.
 */
export function coastMinutesToMinTemp(
  room: Room,
  outdoorTempC: number,
): number {
  const C = capacitanceJPerK(room);
  const UA = room.uaCoefficient;
  if (UA <= EPS || C <= EPS) return MAX_COAST_MINUTES;

  const T0 = room.currentTempC;
  const Tmin = room.minTempC;
  if (T0 <= Tmin) return 0;

  // Without heat, indoor asymptotes to outdoor; can cross min only if outdoor is below min.
  if (outdoorTempC >= Tmin - EPS) return MAX_COAST_MINUTES;

  const denom = T0 - outdoorTempC;
  const numer = Tmin - outdoorTempC;
  if (denom <= EPS || numer <= EPS || numer >= denom) return MAX_COAST_MINUTES;

  const ratio = numer / denom;
  const tSec = -(C / UA) * Math.log(ratio);
  const tMin = tSec / 60;
  if (!Number.isFinite(tMin) || tMin < 0) return MAX_COAST_MINUTES;
  return Math.min(tMin, MAX_COAST_MINUTES);
}

function lumpedCoastMinutes(rooms: readonly Room[], outdoorTempC: number): number {
  let cSum = 0;
  let uaSum = 0;
  let tNum = 0;
  let minNum = 0;
  for (const r of rooms) {
    const c = capacitanceJPerK(r);
    cSum += c;
    uaSum += r.uaCoefficient;
    tNum += r.currentTempC * c;
    minNum += r.minTempC * c;
  }
  if (cSum <= EPS || uaSum <= EPS) return MAX_COAST_MINUTES;
  const Tm = tNum / cSum;
  const TminM = minNum / cSum;
  if (Tm <= TminM) return 0;
  if (outdoorTempC >= TminM - EPS) return MAX_COAST_MINUTES;
  const denom = Tm - outdoorTempC;
  const numer = TminM - outdoorTempC;
  if (denom <= EPS || numer <= EPS || numer >= denom) return MAX_COAST_MINUTES;
  const ratio = numer / denom;
  const tSec = -(cSum / uaSum) * Math.log(ratio);
  const tMin = tSec / 60;
  if (!Number.isFinite(tMin) || tMin < 0) return MAX_COAST_MINUTES;
  return Math.min(tMin, MAX_COAST_MINUTES);
}

function minCoastMinutesAcrossRooms(rooms: readonly Room[], outdoorTempC: number): number {
  let m = MAX_COAST_MINUTES;
  for (const r of rooms) {
    m = Math.min(m, coastMinutesToMinTemp(r, outdoorTempC));
  }
  return m;
}

function thermalHeadroomMinC(rooms: readonly Room[]): number {
  let h = Number.POSITIVE_INFINITY;
  for (const r of rooms) {
    const upper = r.targetTempC + ROOM_PASSIVE_CAP_OFFSET_C;
    h = Math.min(h, upper - r.currentTempC);
  }
  return Number.isFinite(h) ? h : 0;
}

function safePreheatMarginMinC(rooms: readonly Room[]): number {
  let m = Number.POSITIVE_INFINITY;
  for (const r of rooms) {
    m = Math.min(m, r.currentTempC - r.minTempC);
  }
  return Number.isFinite(m) ? m : 0;
}

function thermalStorageLevelNormalized(rooms: readonly Room[]): number {
  let num = 0;
  let w = 0;
  for (const r of rooms) {
    const c = capacitanceJPerK(r);
    const upper = r.targetTempC + ROOM_PASSIVE_CAP_OFFSET_C;
    const span = Math.max(upper - r.minTempC, EPS);
    const level = Math.min(1, Math.max(0, (r.currentTempC - r.minTempC) / span));
    num += level * c;
    w += c;
  }
  if (w <= EPS) return 0;
  return num / w;
}

export type ThermalBatteryInput = {
  rooms: readonly Room[];
  outdoorTempC: number;
};

export type ThermalBatteryEstimate = {
  estimatedCoastMinutes: number;
  timeToLowerComfortBoundMinutes: number;
  thermalHeadroomC: number;
  safePreheatMarginC: number;
  thermalStorageLevelNormalized: number;
};

/**
 * Building-level thermal storage / coast metrics from lumped RC parameters already used by the simulator.
 * Does not call {@link ThermalModel.stepRoom}; intended for traces, MPC prep, and dashboards.
 */
export function estimateThermalBattery(input: ThermalBatteryInput): ThermalBatteryEstimate {
  const { rooms, outdoorTempC } = input;
  const timeToLower = minCoastMinutesAcrossRooms(rooms, outdoorTempC);
  const estimatedCoast = lumpedCoastMinutes(rooms, outdoorTempC);
  return {
    estimatedCoastMinutes: estimatedCoast,
    timeToLowerComfortBoundMinutes: timeToLower,
    thermalHeadroomC: thermalHeadroomMinC(rooms),
    safePreheatMarginC: safePreheatMarginMinC(rooms),
    thermalStorageLevelNormalized: thermalStorageLevelNormalized(rooms),
  };
}

/** Merges thermal-battery fields into an existing diagnostics object (backward-compatible). */
export function mergeThermalBatteryIntoDiagnostics(
  base: DecisionDiagnosticsPayload | undefined,
  estimate: ThermalBatteryEstimate,
): DecisionDiagnosticsPayload {
  return {
    ...base,
    estimatedCoastMinutes: estimate.estimatedCoastMinutes,
    timeToLowerComfortBoundMinutes: estimate.timeToLowerComfortBoundMinutes,
    thermalHeadroomC: estimate.thermalHeadroomC,
    safePreheatMarginC: estimate.safePreheatMarginC,
    thermalStorageLevelNormalized: estimate.thermalStorageLevelNormalized,
  };
}
