import type { DecisionFrame } from '@hc/shared';
import type { ControlDecision } from '../types.js';

/** Builds a {@link DecisionFrame} for snapshots / APIs that predate {@link ControlDecision}. */
export function controlDecisionToDecisionFrame(decision: ControlDecision, now: Date): DecisionFrame {
  return {
    timestamp: decision.decisionTimestampIso ? new Date(decision.decisionTimestampIso) : now,
    action: decision.action,
    reason: decision.reason,
    explanation: decision.explanation,
    forecastHorizonH: decision.forecastHorizonH ?? 0,
    predictedRoomTempsAtOccupancy: decision.predictedRoomTempsAtOccupancy ?? {},
    leadTimeRequiredMinutes: decision.leadTimeRequiredMinutes ?? 0,
    energySavingEstimateKWh: decision.energySavingEstimateKWh ?? 0,
  };
}
