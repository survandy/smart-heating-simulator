/**
 * MPC v1 — bounded discrete planning (no continuous optimizer).
 *
 * **Search:** enumerate all action sequences for the first `prefixSteps` intervals (4^prefixSteps
 * candidates with {OFF, LOW_HEAT, NORMAL, PREHEAT}). Steps after the prefix use
 * {@link pickMpcRolloutTailMode} (bounded adaptive tail: LOW_HEAT / NORMAL / OFF).
 *
 * **Rollout:** idealized plant — each step applies one discrete mode (no compressor min on/off inside
 * scoring; real guards apply in {@link MpcPolicy.evaluate}).
 */

import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
import type { Room, WeatherPoint } from '@hc/shared';
import type { HeatPumpModel } from '../../engine/HeatPumpModel.js';
import type { ThermalModel } from '../../engine/ThermalModel.js';
import { weatherPointTimeMs } from '../../time/simulationTime.js';

export type MpcMode = 'OFF' | 'LOW_HEAT' | 'NORMAL' | 'PREHEAT';

/** °C below weather-compensated normal flow; clamped to {@link MPC_LOW_HEAT_MIN_FLOW_CLAMP_C}. */
export const LOW_HEAT_FLOW_DROP_C = 3;

/** Floor for LOW_HEAT supply temperature (aligned with heat-pump operating limits). */
export const MPC_LOW_HEAT_MIN_FLOW_CLAMP_C = 25;

/** Tunable objective weights (explicit €-like scale via composite penalties). */
export type MpcObjectiveWeights = {
  /** Multiply total simulated electricity cost (€). */
  costEur: number;
  /**
   * Penalty per °C·h integrated **below** each room's `minTempC` (hard comfort bound).
   * Integrand: max(0, minTempC − T).
   */
  comfortBelowMinDegreeHours: number;
  /**
   * Penalty per °C·h when the room is at or above min but **below** `targetTempC`.
   * Integrand: max(0, targetTempC − T) only while T ≥ minTempC (no double count with hard band).
   */
  comfortBelowTargetDegreeHours: number;
  /** Penalty per °C·h above `targetTempC + overshootBandC`. */
  overshootDegreeHours: number;
  /** Flat penalty per heat-pump start in the rollout. */
  heatPumpStart: number;
  /**
   * Penalty per change of planned mode between consecutive horizon steps (including the first
   * post-prefix step that locks to NORMAL).
   */
  modeSwitch: number;
  /** Penalty per step (30 min) spent in PREHEAT vs other modes. */
  preheatStep: number;
  /** Penalty per step in LOW_HEAT (small nudge vs NORMAL — eco slot without full power). */
  lowHeatStep: number;
  /** Per-step gap penalty when heat stops before {@link MpcPlannerConfig.minConsecutiveHeatSteps}. */
  shortHeatStepsViolation: number;
  /** Per-step gap penalty when heat starts before {@link MpcPlannerConfig.minConsecutiveOffSteps}. */
  shortOffStepsViolation: number;
};

export const DEFAULT_MPC_OBJECTIVE_WEIGHTS: MpcObjectiveWeights = {
  costEur: 1,
  comfortBelowMinDegreeHours: 36,
  comfortBelowTargetDegreeHours: 8.5,
  overshootDegreeHours: 2,
  heatPumpStart: 1.15,
  modeSwitch: 0.52,
  preheatStep: 0.022,
  /** Small enough that LOW_HEAT competes with NORMAL in mild/solar price shapes; still > 0 to prefer full NORMAL when cold. */
  lowHeatStep: 0.003,
  shortHeatStepsViolation: 0.85,
  shortOffStepsViolation: 0.45,
};

const UNDERFLOOR_UA_PER_M2 = 5.0;
const MAX_FLOW_CLAMP_C = 42;
const PREHEAT_FLOW_OFFSET_C = 4;
const OVERSHOOT_BAND_C = 1.5;

/** Enumeration order for base-4 prefix indexing. */
const MODES: MpcMode[] = ['OFF', 'LOW_HEAT', 'NORMAL', 'PREHEAT'];

export type MpcPlannerConfig = {
  horizonHours: number;
  stepMinutes: number;
  /** First N steps vary per candidate; remainder uses adaptive tail (see {@link pickMpcRolloutTailMode}). */
  prefixSteps: number;
  weights: MpcObjectiveWeights;
  /**
   * Minimum consecutive simulated **delivering** steps after each start; shorter heat bursts add
   * `shortHeatStepsViolation` proportional to the shortfall.
   */
  minConsecutiveHeatSteps: number;
  /**
   * Minimum consecutive simulated **off** steps before a new start; shorter gaps add
   * `shortOffStepsViolation` proportional to the shortfall.
   */
  minConsecutiveOffSteps: number;
};

export const DEFAULT_MPC_PLANNER_CONFIG: MpcPlannerConfig = {
  horizonHours: 12,
  stepMinutes: 30,
  prefixSteps: 4,
  weights: DEFAULT_MPC_OBJECTIVE_WEIGHTS,
  minConsecutiveHeatSteps: 4,
  minConsecutiveOffSteps: 2,
};

export type MpcRolloutScore = {
  totalObjective: number;
  costEur: number;
  comfortHardPenalty: number;
  comfortTargetPenalty: number;
  comfortPenalty: number;
  overshootPenalty: number;
  cyclePenalty: number;
  switchPenalty: number;
  shortCyclePenalty: number;
  preheatPenalty: number;
  lowHeatPenalty: number;
  heatPumpStarts: number;
  modeSwitchCount: number;
  /** Steps in the post-prefix tail (horizon − prefix). */
  rolloutTailStepCount: number;
  rolloutTailLowHeatSteps: number;
  rolloutTailNormalSteps: number;
  rolloutTailOffSteps: number;
};

/** True when the mode requests compressor heat delivery (not OFF). */
export function mpcModeDeliversHeat(mode: MpcMode): boolean {
  return mode !== 'OFF';
}

/**
 * Deterministic tail policy after the searched prefix: mild outdoor + near-target rooms → LOW_HEAT;
 * warm + solar → OFF; cold / deficit → NORMAL. Uses previous step mode for light persistence.
 * Tail never selects PREHEAT (prefix-only aggressor).
 */
export function pickMpcRolloutTailMode(
  rooms: readonly Room[],
  weather: WeatherPoint,
  previousStepMode: MpcMode | null,
): 'OFF' | 'LOW_HEAT' | 'NORMAL' {
  const tout = weather.outdoorTempC;
  const solar = weather.solarIrradianceWm2;

  const anyNearMinBand = rooms.some((r) => r.currentTempC < r.minTempC + 0.65);
  if (anyNearMinBand) return 'NORMAL';

  const deepBelowTarget = rooms.some((r) => r.currentTempC < r.targetTempC - 0.55);
  if (deepBelowTarget) return 'NORMAL';

  if (tout < 2) return 'NORMAL';
  if (tout < 6 && rooms.some((r) => r.currentTempC < r.targetTempC - 0.28)) return 'NORMAL';

  const allNearTarget = rooms.every((r) => r.currentTempC >= r.targetTempC - 0.22);
  const allLooselyAtTarget = rooms.every((r) => r.currentTempC >= r.targetTempC - 0.08);

  if (tout >= 8 && allLooselyAtTarget && solar >= 95) return 'OFF';

  const mildOutdoor = tout >= 5;
  if (mildOutdoor && allNearTarget) return 'LOW_HEAT';

  if (previousStepMode === 'LOW_HEAT' && tout >= 3 && allNearTarget) return 'LOW_HEAT';
  if (previousStepMode === 'OFF' && tout >= 7 && allLooselyAtTarget && solar >= 55) return 'OFF';

  return 'NORMAL';
}

/** Optional constraints so the planner does not propose first-step modes that execution hold will reject. */
export type MpcPlannerExecutionHold = {
  /** Exclude prefixes whose first mode is `OFF` (pump must stay delivering). */
  forbidFirstStepOff?: boolean;
  /**
   * Exclude prefixes whose first mode delivers heat (`LOW_HEAT`, `NORMAL`, `PREHEAT`);
   * only `OFF` is allowed as step 0.
   */
  forbidFirstStepHeat?: boolean;
};

export type MpcPlanDiagnostics = MpcRolloutScore & {
  chosenFirstMode: MpcMode;
  evaluatedCandidateCount: number;
  planningHorizonHours: number;
  planningStepMinutes: number;
  bestPrefix: readonly MpcMode[];
};

function interpolateWeather(forecast: WeatherPoint[], targetTime: Date): WeatherPoint {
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
      const u = span === 0 ? 0 : (ts - tA) / span;
      const lerp = (x: number, y: number) => x + (y - x) * u;
      return {
        timestamp: new Date(tA + (tB - tA) * u),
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

function normalFlowTempC(outdoorTempC: number, rooms: Room[]): number {
  const totalHeatLoss = rooms.reduce(
    (sum, r) => sum + r.uaCoefficient * (r.targetTempC - outdoorTempC),
    0,
  );
  const totalFloorUA = rooms.reduce((sum, r) => sum + r.floorAreaM2 * UNDERFLOOR_UA_PER_M2, 0);
  const minFlow =
    totalFloorUA > 0 ? outdoorTempC + totalHeatLoss / totalFloorUA : outdoorTempC + 35;
  const outdoorBasedMin = Math.max(25, Math.round(28 - outdoorTempC * 0.3));
  return Math.max(outdoorBasedMin, Math.min(MAX_FLOW_CLAMP_C, Math.round(minFlow)));
}

export function flowTempForMpcMode(
  mode: MpcMode,
  normalFlowRoundedC: number,
): number {
  if (mode === 'OFF') return normalFlowRoundedC;
  if (mode === 'LOW_HEAT') {
    return Math.max(MPC_LOW_HEAT_MIN_FLOW_CLAMP_C, normalFlowRoundedC - LOW_HEAT_FLOW_DROP_C);
  }
  if (mode === 'PREHEAT') {
    return Math.min(MAX_FLOW_CLAMP_C, normalFlowRoundedC + PREHEAT_FLOW_OFFSET_C);
  }
  return normalFlowRoundedC;
}

function enumeratePrefixes(length: number): MpcMode[][] {
  const n = MODES.length ** length;
  const out: MpcMode[][] = [];
  for (let i = 0; i < n; i++) {
    const seq: MpcMode[] = [];
    let x = i;
    for (let k = 0; k < length; k++) {
      seq.push(MODES[x % MODES.length]!);
      x = Math.floor(x / MODES.length);
    }
    out.push(seq);
  }
  return out;
}

function cloneRooms(rooms: Room[]): Room[] {
  return JSON.parse(JSON.stringify(rooms)) as Room[];
}

function mergePlannerConfig(partial?: Partial<MpcPlannerConfig>): MpcPlannerConfig {
  const base = DEFAULT_MPC_PLANNER_CONFIG;
  return {
    ...base,
    ...partial,
    weights: {
      ...base.weights,
      ...partial?.weights,
    },
  };
}

function scoreRollout(params: {
  rooms0: Room[];
  now: Date;
  forecast: WeatherPoint[];
  prices: PricePoint[] | undefined;
  heatPumpModel: HeatPumpModel;
  thermalModel: ThermalModel;
  prefix: readonly MpcMode[];
  config: MpcPlannerConfig;
}): MpcRolloutScore {
  const { rooms0, now, forecast, prices, heatPumpModel, thermalModel, prefix, config } = params;
  const w = config.weights;
  const dtMinutes = config.stepMinutes;
  const dtSeconds = dtMinutes * 60;
  const dtHours = dtMinutes / 60;
  const totalSteps = Math.floor((config.horizonHours * 60) / dtMinutes);
  const prefixLen = Math.min(prefix.length, totalSteps);
  const minHeat = config.minConsecutiveHeatSteps;
  const minOff = config.minConsecutiveOffSteps;

  let rooms = cloneRooms(rooms0);
  let costEur = 0;
  let comfortHardPenalty = 0;
  let comfortTargetPenalty = 0;
  let overshootPenalty = 0;
  let preheatPenalty = 0;
  let lowHeatPenalty = 0;
  let heatPumpStarts = 0;
  let delivering = false;
  let consecutiveOn = 0;
  let consecutiveOff = 10_000;
  let shortCyclePenalty = 0;
  let prevMode: MpcMode | null = null;
  let modeSwitchCount = 0;
  let rolloutTailStepCount = 0;
  let rolloutTailLowHeatSteps = 0;
  let rolloutTailNormalSteps = 0;
  let rolloutTailOffSteps = 0;

  for (let step = 0; step < totalSteps; step++) {
    const simTime = new Date(now.getTime() + step * dtMinutes * 60_000);
    const weather = interpolateWeather(forecast, simTime);
    const month = simTime.getMonth();
    const sourceTemp = heatPumpModel.getSourceTemp(month);

    let mode: MpcMode;
    if (step < prefixLen) {
      mode = prefix[step]!;
    } else {
      const tailPick = pickMpcRolloutTailMode(rooms, weather, prevMode);
      mode = tailPick;
      rolloutTailStepCount++;
      if (tailPick === 'LOW_HEAT') rolloutTailLowHeatSteps++;
      else if (tailPick === 'OFF') rolloutTailOffSteps++;
      else rolloutTailNormalSteps++;
    }

    if (prevMode !== null && mode !== prevMode) {
      modeSwitchCount++;
    }
    prevMode = mode;

    const normalFlow = normalFlowTempC(weather.outdoorTempC, rooms);
    const flowC = flowTempForMpcMode(mode, normalFlow);

    let outputKW = 0;
    let cop = 1;
    if (mpcModeDeliversHeat(mode)) {
      cop = Math.max(0.1, heatPumpModel.calcCOP(sourceTemp, flowC));
      outputKW = heatPumpModel.calcOutputKW(sourceTemp, flowC);
    }

    const nextDelivering = outputKW > 0.05;

    if (nextDelivering && !delivering) {
      if (consecutiveOff < minOff) {
        shortCyclePenalty += (minOff - consecutiveOff) * w.shortOffStepsViolation;
      }
      heatPumpStarts++;
      consecutiveOn = 1;
      consecutiveOff = 0;
    } else if (!nextDelivering && delivering) {
      if (consecutiveOn < minHeat) {
        shortCyclePenalty += (minHeat - consecutiveOn) * w.shortHeatStepsViolation;
      }
      consecutiveOff = 1;
      consecutiveOn = 0;
    } else if (nextDelivering && delivering) {
      consecutiveOn++;
    } else {
      consecutiveOff++;
    }
    delivering = nextDelivering;

    if (mode === 'PREHEAT') {
      preheatPenalty += w.preheatStep * dtHours;
    }
    if (mode === 'LOW_HEAT') {
      lowHeatPenalty += w.lowHeatStep * dtHours;
    }

    const pricePoint =
      prices !== undefined && prices.length > 0 ? nordPoolProvider.getPriceAt(prices, simTime) : null;
    const priceEurKwh = pricePoint?.priceEurKwh ?? 0;
    if (nextDelivering) {
      const elecKW = outputKW / cop;
      costEur += elecKW * dtHours * priceEurKwh;
    }

    const totalArea = rooms.reduce((s, r) => s + r.floorAreaM2, 0);
    for (const room of rooms) {
      const share = totalArea > 0 ? outputKW * (room.floorAreaM2 / totalArea) : 0;
      const nextTemp = thermalModel.stepRoom(
        room,
        share,
        weather.outdoorTempC,
        weather.solarIrradianceWm2,
        0,
        dtSeconds,
      );
      room.currentTempC = nextTemp;

      const belowMin = Math.max(0, room.minTempC - room.currentTempC);
      comfortHardPenalty += belowMin * dtHours * w.comfortBelowMinDegreeHours;

      if (room.currentTempC >= room.minTempC) {
        const belowTarget = Math.max(0, room.targetTempC - room.currentTempC);
        comfortTargetPenalty += belowTarget * dtHours * w.comfortBelowTargetDegreeHours;
      }

      const over = Math.max(0, room.currentTempC - (room.targetTempC + OVERSHOOT_BAND_C));
      overshootPenalty += over * dtHours * w.overshootDegreeHours;
    }
  }

  const cyclePenalty = heatPumpStarts * w.heatPumpStart;
  const switchPenalty = modeSwitchCount * w.modeSwitch;
  const comfortPenalty = comfortHardPenalty + comfortTargetPenalty;
  const totalObjective =
    w.costEur * costEur +
    comfortPenalty +
    overshootPenalty +
    cyclePenalty +
    switchPenalty +
    shortCyclePenalty +
    preheatPenalty +
    lowHeatPenalty;

  return {
    totalObjective,
    costEur,
    comfortHardPenalty,
    comfortTargetPenalty,
    comfortPenalty,
    overshootPenalty,
    cyclePenalty,
    switchPenalty,
    shortCyclePenalty,
    preheatPenalty,
    lowHeatPenalty,
    heatPumpStarts,
    modeSwitchCount,
    rolloutTailStepCount,
    rolloutTailLowHeatSteps,
    rolloutTailNormalSteps,
    rolloutTailOffSteps,
  };
}

function firstStepViolatesHold(
  first: MpcMode,
  hold: MpcPlannerExecutionHold | undefined,
): boolean {
  if (hold === undefined) return false;
  if (hold.forbidFirstStepOff === true && first === 'OFF') return true;
  if (hold.forbidFirstStepHeat === true && mpcModeDeliversHeat(first)) return true;
  return false;
}

/**
 * Plans the first control mode by evaluating all `4^prefixSteps` prefixes (adaptive rollout tail).
 */
export function planMpcFirstMode(params: {
  rooms: Room[];
  now: Date;
  forecast: WeatherPoint[];
  prices?: PricePoint[];
  heatPumpModel: HeatPumpModel;
  thermalModel: ThermalModel;
  config?: Partial<MpcPlannerConfig>;
  executionHold?: MpcPlannerExecutionHold;
}): MpcPlanDiagnostics {
  const config = mergePlannerConfig(params.config);

  const prefixes = enumeratePrefixes(config.prefixSteps);
  const hold = params.executionHold;
  let best: MpcRolloutScore | null = null;
  let bestPrefix: MpcMode[] = prefixes[0]!;
  let evaluated = 0;

  const consider = (prefix: MpcMode[]): void => {
    const sc = scoreRollout({
      rooms0: params.rooms,
      now: params.now,
      forecast: params.forecast,
      prices: params.prices,
      heatPumpModel: params.heatPumpModel,
      thermalModel: params.thermalModel,
      prefix,
      config,
    });
    evaluated++;
    if (best === null || sc.totalObjective < best.totalObjective) {
      best = sc;
      bestPrefix = [...prefix];
    }
  };

  for (const prefix of prefixes) {
    if (firstStepViolatesHold(prefix[0]!, hold)) continue;
    consider(prefix);
  }

  if (best === null) {
    for (const prefix of prefixes) {
      consider(prefix);
    }
  }

  return {
    ...best!,
    chosenFirstMode: bestPrefix[0]!,
    evaluatedCandidateCount: evaluated,
    planningHorizonHours: config.horizonHours,
    planningStepMinutes: config.stepMinutes,
    bestPrefix,
  };
}

/** Evaluate one rollout (prefix + NORMAL tail); exposed for tests and offline diagnostics. */
export function evaluateMpcRollout(params: {
  rooms0: Room[];
  now: Date;
  forecast: WeatherPoint[];
  prices?: PricePoint[];
  heatPumpModel: HeatPumpModel;
  thermalModel: ThermalModel;
  prefix: readonly MpcMode[];
  config?: Partial<MpcPlannerConfig>;
}): MpcRolloutScore {
  return scoreRollout({
    rooms0: params.rooms0,
    now: params.now,
    forecast: params.forecast,
    prices: params.prices,
    heatPumpModel: params.heatPumpModel,
    thermalModel: params.thermalModel,
    prefix: params.prefix,
    config: mergePlannerConfig(params.config),
  });
}
