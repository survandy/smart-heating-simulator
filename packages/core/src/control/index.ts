/**
 * Unified control policy layer (`HeatingControlPolicy` + `ControlContext` / `ControlDecision`).
 *
 * Intended consumers:
 * - **Live simulation / HA bridge** — one `evaluate` contract whether the backend uses heuristics or future MPC.
 * - **Historical comparison** — swap policies (naive vs forecast-aware vs experimental) behind the same interface.
 * - **Future MPC** — implement `HeatingControlPolicy` with an optimizer; orchestration stays unchanged.
 *
 * **Observability:** `decisionKind`, `insightTags`, and `diagnostics` on {@link ControlDecision} support debug traces,
 * dashboard insights, and attaching MPC objective residuals without changing legacy `reason` / benchmark contracts.
 *
 * Adapters delegate to `DecisionEngine`, `NaiveController`, and `ForecastAwareController` without altering their internals.
 */

export type {
  ControlContext,
  ControlDecision,
  ControlHeatingStrategy,
  HeatingControlPolicy,
} from './types.js';
export { decisionFrameToControlDecision } from './mappers/decisionFrame.js';
export { heatingCommandToControlDecision } from './mappers/heatingCommand.js';
export { createDecisionEnginePolicy } from './adapters/decisionEnginePolicy.js';
export { createForecastAwarePolicy } from './adapters/forecastAwarePolicy.js';
export { createNaiveControllerPolicy } from './adapters/naiveControllerPolicy.js';
export { controlDecisionToDecisionFrame } from './mappers/controlDecisionToDecisionFrame.js';
export {
  createDefaultLivePolicy,
  createDefaultBaselinePolicy,
  createDefaultSmartPolicy,
  createDefaultMpcPolicy,
} from './defaultPolicies.js';
export type { MpcGovernorParams, MpcPolicyDeps, MpcExecutionHoldMinutes } from './mpc/MpcPolicy.js';
export { DEFAULT_MPC_GOVERNOR_PARAMS, DEFAULT_MPC_EXECUTION_HOLD_MINUTES } from './mpc/MpcPolicy.js';
export type {
  MpcMode,
  MpcPlannerConfig,
  MpcObjectiveWeights,
  MpcPlanDiagnostics,
  MpcPlannerExecutionHold,
} from './mpc/mpcPlanner.js';
export {
  planMpcFirstMode,
  evaluateMpcRollout,
  DEFAULT_MPC_PLANNER_CONFIG,
  DEFAULT_MPC_OBJECTIVE_WEIGHTS,
} from './mpc/mpcPlanner.js';
export { MpcPolicy, createMpcPolicy } from './mpc/MpcPolicy.js';
export type { ControlDecisionKind, ControlInsightTag } from './reasonCodes.js';
export {
  observabilityFromDecisionFrame,
  observabilityFromHeatingCommand,
  observabilityFromNaivePolicy,
} from './reasonModel.js';
