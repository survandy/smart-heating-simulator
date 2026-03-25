import { DecisionEngine } from '../engine/DecisionEngine.js';
import type { EngineConfig } from '../engine/DecisionEngine.js';
import type { ForecastAwareController } from '../engine/ForecastAwareController.js';
import type { HeatPumpModel } from '../engine/HeatPumpModel.js';
import type { NaiveController } from '../engine/NaiveController.js';
import type { ThermalModel } from '../engine/ThermalModel.js';
import { createDecisionEnginePolicy } from './adapters/decisionEnginePolicy.js';
import { createForecastAwarePolicy } from './adapters/forecastAwarePolicy.js';
import { createNaiveControllerPolicy } from './adapters/naiveControllerPolicy.js';
import { createMpcPolicy, type MpcPolicyDeps } from './mpc/MpcPolicy.js';
import type { MpcPlannerConfig } from './mpc/mpcPlanner.js';
import type { HeatingControlPolicy } from './types.js';

/** Live / dashboard thermostat path: same as `new DecisionEngine(...).evaluate` via adapter. */
export function createDefaultLivePolicy(deps: {
  thermalModel: ThermalModel;
  engineConfig: EngineConfig;
  heatPumpModel: HeatPumpModel;
}): HeatingControlPolicy {
  const engine = new DecisionEngine(deps.thermalModel, deps.engineConfig, deps.heatPumpModel);
  return createDecisionEnginePolicy(engine);
}

/** Comparison naive / Salus track. */
export function createDefaultBaselinePolicy(naive: NaiveController): HeatingControlPolicy {
  return createNaiveControllerPolicy(naive);
}

/** Comparison forecast-aware track. */
export function createDefaultSmartPolicy(controller: ForecastAwareController): HeatingControlPolicy {
  return createForecastAwarePolicy(controller);
}

/** Discrete MPC v1 smart track (does not replace {@link createDefaultSmartPolicy}). */
export function createDefaultMpcPolicy(
  deps: MpcPolicyDeps,
  plannerOverrides?: Partial<MpcPlannerConfig>,
): HeatingControlPolicy {
  return createMpcPolicy(deps, plannerOverrides);
}
