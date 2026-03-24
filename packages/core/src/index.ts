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
