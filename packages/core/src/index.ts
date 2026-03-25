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
export { validateScenario, BenchmarkScenarioValidationError } from './benchmark/validateScenario.js';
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
