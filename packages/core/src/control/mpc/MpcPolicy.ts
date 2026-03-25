import type { PricePoint } from '@hc/forecast';
import { nordPoolProvider } from '@hc/forecast';
import type { HeatPumpState } from '@hc/shared';
import { estimateThermalBattery } from '../../thermal/thermalBattery.js';
import type { HeatPumpModel } from '../../engine/HeatPumpModel.js';
import type { ThermalModel } from '../../engine/ThermalModel.js';
import type { ControlInsightTag } from '../reasonCodes.js';
import type { ControlContext, ControlDecision, HeatingControlPolicy } from '../types.js';
import {
  type MpcMode,
  type MpcPlannerConfig,
  flowTempForMpcMode,
  planMpcFirstMode,
} from './mpcPlanner.js';

const UNDERFLOOR_UA_PER_M2 = 5.0;
const MAX_FLOW_CLAMP_C = 42;

/** Wider than thermostat-style heuristic — aligns with STOP band used for early-stop override. */
const MPC_STOP_BAND_C = 1.65;
const MPC_START_BAND_C = 0.42;

/** Closed-loop guardrails applied after open-loop MPC planning. */
export type MpcGovernorParams = {
  minComfortMarginC: number;
  targetUndershootBlockC: number;
  minCoastReserveMinutes: number;
  offStopMinLiftC: number;
};

export const DEFAULT_MPC_GOVERNOR_PARAMS: MpcGovernorParams = {
  minComfortMarginC: 1.1,
  targetUndershootBlockC: 0.22,
  minCoastReserveMinutes: 195,
  offStopMinLiftC: 0.55,
};

/** Minimum time the pump must stay on (after START) or off (after STOP) before MPC may request the opposite switch. */
export type MpcExecutionHoldMinutes = {
  minOnHoldMinutes: number;
  minOffHoldMinutes: number;
};

export const DEFAULT_MPC_EXECUTION_HOLD_MINUTES: MpcExecutionHoldMinutes = {
  minOnHoldMinutes: 28,
  minOffHoldMinutes: 18,
};

function normalFlowTempC(outdoorTempC: number, rooms: ControlContext['rooms']): number {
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

function flowForMode(mode: MpcMode, outdoorTempC: number, rooms: ControlContext['rooms']): number {
  const n = normalFlowTempC(outdoorTempC, rooms);
  return flowTempForMpcMode(mode, n);
}

function mergeGovernor(partial?: Partial<MpcGovernorParams>): MpcGovernorParams {
  return { ...DEFAULT_MPC_GOVERNOR_PARAMS, ...partial };
}

function mergeExecutionHold(
  partial?: Partial<MpcExecutionHoldMinutes>,
): MpcExecutionHoldMinutes {
  return { ...DEFAULT_MPC_EXECUTION_HOLD_MINUTES, ...partial };
}

export type MpcPolicyDeps = {
  thermalModel: ThermalModel;
  heatPumpModel: HeatPumpModel;
  minRuntimeMinutes?: number;
  minOffTimeMinutes?: number;
  plannerConfig?: Partial<MpcPlannerConfig>;
  governorParams?: Partial<MpcGovernorParams>;
  /** Execution anti-cycle holds (defaults {@link DEFAULT_MPC_EXECUTION_HOLD_MINUTES}); max with compressor mins. */
  executionHoldMinutes?: Partial<MpcExecutionHoldMinutes>;
};

/**
 * Model-predictive style policy: discrete {OFF, LOW_HEAT, NORMAL, PREHEAT} plan over a short horizon, then map to
 * START/STOP/HOLD with the same pump semantics as other policies.
 */
export class MpcPolicy implements HeatingControlPolicy {
  private readonly minRuntime: number;
  private readonly minOff: number;
  private readonly governor: MpcGovernorParams;
  private readonly executionHold: MpcExecutionHoldMinutes;

  constructor(
    private readonly deps: MpcPolicyDeps,
    private readonly plannerOverrides?: Partial<MpcPlannerConfig>,
  ) {
    this.minRuntime = deps.minRuntimeMinutes ?? 10;
    this.minOff = deps.minOffTimeMinutes ?? 5;
    this.governor = mergeGovernor(deps.governorParams);
    this.executionHold = mergeExecutionHold(deps.executionHoldMinutes);
  }

  evaluate(context: ControlContext): ControlDecision {
    const { now, rooms, pump, weatherForecast, priceForecast } = context;
    const nowMs = now.getTime();
    const month = now.getMonth();
    const outdoor = weatherForecast[0]?.outdoorTempC ?? 0;

    const comfortAllowsEarlyStop = rooms.every(
      (r) => r.currentTempC > r.targetTempC + MPC_STOP_BAND_C,
    );
    const comfortRequiresHeat =
      rooms.some((r) => r.currentTempC < r.minTempC + 0.55) ||
      rooms.some((r) => r.currentTempC < r.targetTempC - 1.05);

    const effectiveOnHold = Math.max(this.minRuntime, this.executionHold.minOnHoldMinutes);
    const effectiveOffHold = Math.max(this.minOff, this.executionHold.minOffHoldMinutes);

    let minutesSinceStart = 0;
    let onHoldActive = false;
    if (pump.running && pump.lastStartedAt !== null) {
      minutesSinceStart = (nowMs - pump.lastStartedAt.getTime()) / 60_000;
      onHoldActive = minutesSinceStart < effectiveOnHold;
    }
    let minutesSinceStop = 0;
    let offHoldActive = false;
    if (!pump.running && pump.lastStoppedAt !== null) {
      minutesSinceStop = (nowMs - pump.lastStoppedAt.getTime()) / 60_000;
      offHoldActive = minutesSinceStop < effectiveOffHold;
    }
    const onHoldRemaining = onHoldActive ? Math.max(0, effectiveOnHold - minutesSinceStart) : 0;
    const offHoldRemaining = offHoldActive ? Math.max(0, effectiveOffHold - minutesSinceStop) : 0;

    const forbidFirstOff = onHoldActive && pump.running && !comfortAllowsEarlyStop;
    const forbidFirstHeat = offHoldActive && !pump.running && !comfortRequiresHeat;
    const comfortOverrideDueToHold =
      (offHoldActive && comfortRequiresHeat) || (onHoldActive && comfortAllowsEarlyStop);

    const battery = estimateThermalBattery({ rooms, outdoorTempC: outdoor });

    const plan = planMpcFirstMode({
      rooms,
      now,
      forecast: weatherForecast,
      prices: priceForecast,
      heatPumpModel: this.deps.heatPumpModel,
      thermalModel: this.deps.thermalModel,
      config: { ...this.deps.plannerConfig, ...this.plannerOverrides },
      executionHold: {
        forbidFirstStepOff: forbidFirstOff,
        forbidFirstStepHeat: forbidFirstHeat,
      },
    });

    const plannedMode = plan.chosenFirstMode;
    const g = this.governor;

    let mpcGovernorReason:
      | 'near_min_margin'
      | 'below_target_band'
      | 'thin_coast_reserve'
      | 'off_stop_hysteresis'
      | undefined;
    const nearMin = rooms.some((r) => r.currentTempC < r.minTempC + g.minComfortMarginC);
    const belowTargetBand = rooms.some(
      (r) => r.currentTempC < r.targetTempC - g.targetUndershootBlockC,
    );
    const thinReserve =
      battery.timeToLowerComfortBoundMinutes < g.minCoastReserveMinutes;
    const offStopHysteresis =
      pump.running &&
      rooms.some((r) => r.currentTempC < r.targetTempC + g.offStopMinLiftC);

    const governorUnsafeOff =
      plannedMode === 'OFF' && (nearMin || belowTargetBand || thinReserve || offStopHysteresis);

    if (governorUnsafeOff) {
      if (nearMin) mpcGovernorReason = 'near_min_margin';
      else if (belowTargetBand) mpcGovernorReason = 'below_target_band';
      else if (thinReserve) mpcGovernorReason = 'thin_coast_reserve';
      else mpcGovernorReason = 'off_stop_hysteresis';
    }

    let mode: MpcMode = governorUnsafeOff ? 'NORMAL' : plannedMode;

    let executionHoldReason: 'on_hold_keep_heat' | 'off_hold_keep_cool' | undefined;
    let actionSwitchBlocked = false;
    if (pump.running && onHoldActive && !comfortAllowsEarlyStop && mode === 'OFF') {
      mode = 'NORMAL';
      actionSwitchBlocked = true;
      executionHoldReason = 'on_hold_keep_heat';
    }
    if (
      !pump.running &&
      offHoldActive &&
      !comfortRequiresHeat &&
      (mode === 'LOW_HEAT' || mode === 'NORMAL' || mode === 'PREHEAT')
    ) {
      mode = 'OFF';
      actionSwitchBlocked = true;
      executionHoldReason = 'off_hold_keep_cool';
    }

    const targetFlowTempC = flowForMode(mode, outdoor, rooms);
    const sourceTemp = this.deps.heatPumpModel.getSourceTemp(month);
    const estimatedCOP = Math.max(
      0.1,
      this.deps.heatPumpModel.calcCOP(sourceTemp, targetFlowTempC),
    );

    const minutesCheap =
      priceForecast !== undefined && priceForecast.length > 0
        ? nordPoolProvider.minutesUntilNextCheapHour(priceForecast, now)
        : null;
    const minutesExpensive =
      priceForecast !== undefined && priceForecast.length > 0
        ? nordPoolProvider.minutesUntilNextExpensiveHour(priceForecast, now)
        : null;

    const currentPrice =
      priceForecast !== undefined && priceForecast.length > 0
        ? nordPoolProvider.getPriceAt(priceForecast, now)
        : null;

    const govTag = governorUnsafeOff
      ? `→NORMAL(${mpcGovernorReason ?? 'governor'})`
      : '';
    const holdInner = onHoldActive
      ? `ON ${onHoldRemaining.toFixed(0)}m`
      : `OFF ${offHoldRemaining.toFixed(0)}m`;
    const holdTag =
      onHoldActive || offHoldActive ? `[hold:${holdInner}]` : '';

    const baseDiag = {
      planningHorizonHours: plan.planningHorizonHours,
      planningStepMinutes: plan.planningStepMinutes,
      chosenMpcMode: plannedMode,
      effectiveMpcMode: mode,
      mpcGovernorOverride: governorUnsafeOff,
      ...(mpcGovernorReason !== undefined ? { mpcGovernorReason } : {}),
      evaluatedCandidateCount: plan.evaluatedCandidateCount,
      estimatedPlanCostEur: plan.costEur,
      estimatedHardComfortPenalty: plan.comfortHardPenalty,
      estimatedTargetComfortPenalty: plan.comfortTargetPenalty,
      estimatedComfortPenalty: plan.comfortPenalty,
      estimatedOvershootPenalty: plan.overshootPenalty,
      estimatedCyclePenalty: plan.cyclePenalty,
      estimatedSwitchPenalty: plan.switchPenalty,
      estimatedShortCyclePenalty: plan.shortCyclePenalty,
      estimatedPreheatPenalty: plan.preheatPenalty,
      estimatedLowHeatPenalty: plan.lowHeatPenalty,
      actionSwitchCountEstimate: plan.modeSwitchCount,
      mpcRolloutTailTotalSteps: plan.rolloutTailStepCount,
      mpcRolloutTailLowHeatSteps: plan.rolloutTailLowHeatSteps,
      mpcRolloutTailNormalSteps: plan.rolloutTailNormalSteps,
      mpcRolloutTailOffSteps: plan.rolloutTailOffSteps,
      estimatedCoastMinutes: battery.estimatedCoastMinutes,
      timeToLowerComfortBoundMinutes: battery.timeToLowerComfortBoundMinutes,
      thermalHeadroomC: battery.thermalHeadroomC,
      safePreheatMarginC: battery.safePreheatMarginC,
      thermalStorageLevelNormalized: battery.thermalStorageLevelNormalized,
      requestedFlowTempC: targetFlowTempC,
      forecastWindowHours: plan.planningHorizonHours,
      estimatedCOP,
      currentPriceEurKwh: currentPrice?.priceEurKwh,
      executionHoldActive: onHoldActive || offHoldActive,
      ...(onHoldActive ? { executionHoldMode: 'ON' as const } : {}),
      ...(offHoldActive ? { executionHoldMode: 'OFF' as const } : {}),
      ...(onHoldActive || offHoldActive
        ? {
            executionHoldRemainingMinutes: onHoldActive ? onHoldRemaining : offHoldRemaining,
          }
        : {}),
      ...(executionHoldReason !== undefined ? { executionHoldReason } : {}),
      comfortOverrideDueToHold,
      ...(actionSwitchBlocked ? { actionSwitchBlocked: true } : {}),
      ...(minutesCheap !== null ? { minutesToNextCheapWindow: minutesCheap } : {}),
      ...(minutesExpensive !== null ? { minutesToNextExpensiveWindow: minutesExpensive } : {}),
    };

    const extTags: ControlInsightTag[] = ['FLOW_TEMP_ADJUSTED'];
    if (mode === 'PREHEAT') extTags.push('FORECAST_PREHEAT');

    if (pump.running && pump.lastStartedAt !== null) {
      const runtimeMinutes = (nowMs - pump.lastStartedAt.getTime()) / 60_000;
      if (runtimeMinutes < this.minRuntime) {
        return {
          action: 'HOLD',
          reason: 'COMPRESSOR_PROTECTION',
          explanation: `MPC mode=${mode} blocked: min runtime ${this.minRuntime} min (${runtimeMinutes.toFixed(1)} min).`,
          decisionKind: pump.running ? 'COMPRESSOR_MIN_ON' : 'COMPRESSOR_MIN_OFF',
          insightTags: extTags,
          diagnostics: {
            ...baseDiag,
            compressorProtectionActive: true,
            comfortMarginC: this.minRuntime - runtimeMinutes,
          },
          targetFlowTempC,
          strategy: mode === 'PREHEAT' ? 'PRE_HEAT' : 'STABLE_COLD',
          forecastHorizonH: plan.planningHorizonHours,
        };
      }
    }

    if (!pump.running && pump.lastStoppedAt !== null) {
      const minutesSinceStop = (nowMs - pump.lastStoppedAt.getTime()) / 60_000;
      if (minutesSinceStop < this.minOff) {
        return {
          action: 'HOLD',
          reason: 'COMPRESSOR_PROTECTION',
          explanation: `MPC mode=${mode} blocked: min off-time ${this.minOff} min (${minutesSinceStop.toFixed(1)} min).`,
          decisionKind: 'COMPRESSOR_MIN_OFF',
          insightTags: extTags,
          diagnostics: {
            ...baseDiag,
            compressorProtectionActive: true,
          },
          targetFlowTempC,
          strategy: 'STABLE_COLD',
          forecastHorizonH: plan.planningHorizonHours,
        };
      }
    }

    const anyRoomCold =
      mode !== 'OFF' && rooms.some((r) => r.currentTempC < r.targetTempC - MPC_START_BAND_C);
    const allRoomsWarm = rooms.every((r) => r.currentTempC > r.targetTempC + MPC_STOP_BAND_C);

    let action: ControlDecision['action'];
    if (mode === 'OFF') {
      action = pump.running ? 'STOP' : 'HOLD';
    } else if (pump.running) {
      action = allRoomsWarm ? 'STOP' : 'HOLD';
    } else {
      action = anyRoomCold ? 'START' : 'HOLD';
    }

    let decisionKind: ControlDecision['decisionKind'];
    if (action === 'STOP') {
      decisionKind = 'NO_HEAT_DEMAND';
    } else if (action === 'START') {
      decisionKind =
        mode === 'PREHEAT' || currentPrice?.isCheap
          ? 'PRICE_PREHEAT'
          : 'COMFORT_RECOVERY';
    } else {
      decisionKind = mode === 'OFF' ? 'NO_HEAT_DEMAND' : 'NO_HEAT_DEMAND';
    }

    const stratLine = `MPC v1 plan=${plannedMode}${govTag}${holdTag} flow=${targetFlowTempC}°C obj≈${plan.totalObjective.toFixed(3)} (€${plan.costEur.toFixed(3)} hard${plan.comfortHardPenalty.toFixed(2)} tgt${plan.comfortTargetPenalty.toFixed(2)} sw${plan.switchPenalty.toFixed(2)})`;
    const explanation =
      action === 'START'
        ? `MPC START (${stratLine})`
        : action === 'STOP'
          ? `MPC STOP (${stratLine})`
          : `MPC HOLD (${stratLine})`;

    return {
      action,
      reason: action === 'START' ? 'PREHEAT_REQUIRED' : 'ALL_COMFORTABLE',
      explanation,
      decisionKind,
      insightTags: extTags,
      diagnostics: baseDiag,
      targetFlowTempC,
      strategy: mode === 'PREHEAT' ? 'PRE_HEAT' : 'STABLE_COLD',
      forecastHorizonH: plan.planningHorizonHours,
      estimatedCOP,
      estimatedSavingVsNaive: ((estimatedCOP - 3.0) / 3.0) * 100,
      currentPriceEurKwh: currentPrice?.priceEurKwh,
      isPriceCheap: currentPrice?.isCheap,
      isPriceExpensive: currentPrice?.isExpensive,
    };
  }
}

export function createMpcPolicy(
  deps: MpcPolicyDeps,
  plannerOverrides?: Partial<MpcPlannerConfig>,
): HeatingControlPolicy {
  return new MpcPolicy(deps, plannerOverrides);
}
