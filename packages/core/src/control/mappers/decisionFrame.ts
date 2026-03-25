import type { DecisionFrame, HeatPumpState } from '@hc/shared';
import { observabilityFromDecisionFrame } from '../reasonModel.js';
import type { ControlDecision } from '../types.js';

/** Maps legacy {@link DecisionFrame} into {@link ControlDecision} without recomputing control logic. */
export function decisionFrameToControlDecision(
  frame: DecisionFrame,
  ctx: { pump: HeatPumpState; now: Date },
): ControlDecision {
  const obs = observabilityFromDecisionFrame(frame, ctx.pump, ctx.now.getTime());
  return {
    action: frame.action,
    reason: frame.reason,
    explanation: frame.explanation,
    forecastHorizonH: frame.forecastHorizonH,
    leadTimeRequiredMinutes: frame.leadTimeRequiredMinutes,
    predictedRoomTempsAtOccupancy: frame.predictedRoomTempsAtOccupancy,
    energySavingEstimateKWh: frame.energySavingEstimateKWh,
    decisionTimestampIso: frame.timestamp.toISOString(),
    ...obs,
  };
}
