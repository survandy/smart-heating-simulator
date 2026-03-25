export { ThermalModel } from './engine/ThermalModel.js';
export type { SimulationTrajectory } from './engine/ThermalModel.js';
export { HeatPumpModel } from './engine/HeatPumpModel.js';
export type { HeatPumpConfig } from './engine/HeatPumpModel.js';
export { DecisionEngine } from './engine/DecisionEngine.js';
export type { EngineConfig } from './engine/DecisionEngine.js';
export { NaiveController } from './engine/NaiveController.js';
export { ForecastAwareController } from './engine/ForecastAwareController.js';
export type { HeatingConfig, NightSetbackConfig } from './engine/ForecastAwareController.js';
export { ComparisonEngine } from './engine/ComparisonEngine.js';
export type {
  ComparisonReport,
  ComparisonSimTrackResult,
  ComparisonSimTrackResult as SimTrackResult,
  PricesUnavailableReason,
} from '@hc/shared';

export type {
  BenchmarkScenario,
  BenchmarkEvaluationMetrics,
  BenchmarkRunIndex,
  BenchmarkScenarioResultFile,
} from './benchmark/types.js';
export { BENCHMARK_SCHEMA_VERSION } from './benchmark/types.js';
export { BENCHMARK_SCENARIOS, loadBenchmarkScenarios } from './benchmark/scenarios/index.js';
export {
  runAllBenchmarks,
  runBenchmarkScenario,
  findMonorepoRoot,
} from './benchmark/runner.js';
export {
  createBenchmarkComparisonEngine,
  createBenchmarkMpcComparisonEngine,
  BENCHMARK_MPC_PLANNER_OVERRIDES,
} from './benchmark/engineFactory.js';
export { validateScenario, BenchmarkScenarioValidationError } from './benchmark/validateScenario.js';
export { buildEvaluationMetrics } from './benchmark/computeMetrics.js';
export { cloneRooms } from './benchmark/engineFactory.js';
export { acceptGoldenFromCurrent } from './benchmark/acceptGolden.js';
export type {
  GoldenCompareReport,
  ScenarioGoldenCompareResult,
  MetricDiffEntry,
} from './benchmark/compareGolden.js';
export {
  compareGoldenDirectories,
  compareScenarioFiles,
  writeCompareReportArtifacts,
  formatCompareReportMarkdown,
  parseScenarioResultFile,
  GOLDEN_COMPARE_SCHEMA_VERSION,
} from './benchmark/compareGolden.js';
export { GUARDRAILS_CONFIG, type GuardrailsConfig } from './benchmark/guardrails.config.js';
export {
  buildDhwBenchmarkReport,
  formatDhwBenchmarkMarkdown,
  writeDhwBenchmarkArtifacts,
  DHW_BENCHMARK_REPORT_SCHEMA_VERSION,
} from './benchmark/dhwBenchmarkReport.js';
export type { DhwBenchmarkReport, DhwBenchmarkScenarioRow } from './benchmark/dhwBenchmarkReport.js';
export { scenarioWithoutDhw, isDhwBenchmarkScenario } from './benchmark/dhwScenarioUtils.js';

export type {
  DhwTankConfig,
  DhwDrawProfile,
  DhwDrawWindow,
  DhwHeuristicDecision,
  DhwHeuristicParams,
  DhwScenarioAttachment,
} from './dhw/types.js';
export { DEFAULT_DHW_HEURISTIC_PARAMS } from './dhw/types.js';
export {
  stepDhwTank,
  decideNaiveDhw,
  decidePriceAwareDhw,
  defaultBenchmarkDhwDrawProfile,
  minuteOfDayUtc,
  drawCoolingAtMinute,
} from './dhw/index.js';
export type { DhwStepDiagnostics } from '@hc/shared';

export { weatherPointTimeMs, filterForecastFromSimTime } from './time/simulationTime.js';
export {
  estimateThermalBattery,
  mergeThermalBatteryIntoDiagnostics,
  coastMinutesToMinTemp,
  ROOM_PASSIVE_CAP_OFFSET_C,
} from './thermal/thermalBattery.js';
export type { ThermalBatteryEstimate, ThermalBatteryInput } from './thermal/thermalBattery.js';
export type { ControlDecisionKind, ControlInsightTag } from './control/reasonCodes.js';
export {
  observabilityFromDecisionFrame,
  observabilityFromHeatingCommand,
  observabilityFromNaivePolicy,
} from './control/reasonModel.js';

export type {
  ControlContext,
  ControlDecision,
  ControlHeatingStrategy,
  HeatingControlPolicy,
} from './control/types.js';
export { decisionFrameToControlDecision } from './control/mappers/decisionFrame.js';
export { heatingCommandToControlDecision } from './control/mappers/heatingCommand.js';
export { createDecisionEnginePolicy } from './control/adapters/decisionEnginePolicy.js';
export { createForecastAwarePolicy } from './control/adapters/forecastAwarePolicy.js';
export { createNaiveControllerPolicy } from './control/adapters/naiveControllerPolicy.js';
export { controlDecisionToDecisionFrame } from './control/mappers/controlDecisionToDecisionFrame.js';
export {
  createDefaultLivePolicy,
  createDefaultBaselinePolicy,
  createDefaultSmartPolicy,
  createDefaultMpcPolicy,
} from './control/defaultPolicies.js';
export type {
  MpcGovernorParams,
  MpcPolicyDeps,
  MpcExecutionHoldMinutes,
} from './control/mpc/MpcPolicy.js';
export {
  DEFAULT_MPC_GOVERNOR_PARAMS,
  DEFAULT_MPC_EXECUTION_HOLD_MINUTES,
} from './control/mpc/MpcPolicy.js';
export type {
  MpcMode,
  MpcPlannerConfig,
  MpcObjectiveWeights,
  MpcPlanDiagnostics,
  MpcPlannerExecutionHold,
} from './control/mpc/mpcPlanner.js';
export {
  planMpcFirstMode,
  evaluateMpcRollout,
  DEFAULT_MPC_PLANNER_CONFIG,
  DEFAULT_MPC_OBJECTIVE_WEIGHTS,
  MpcPolicy,
  createMpcPolicy,
} from './control/mpc/index.js';
