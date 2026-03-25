import type { Room } from '@hc/shared';
import {
  createDefaultBaselinePolicy,
  createDefaultMpcPolicy,
  createDefaultSmartPolicy,
} from '../control/defaultPolicies.js';
import { ComparisonEngine } from '../engine/ComparisonEngine.js';
import { ForecastAwareController, type HeatingConfig } from '../engine/ForecastAwareController.js';
import { HeatPumpModel, type HeatPumpConfig } from '../engine/HeatPumpModel.js';
import { NaiveController } from '../engine/NaiveController.js';
import { ThermalModel } from '../engine/ThermalModel.js';
import type { MpcPlannerConfig } from '../control/mpc/mpcPlanner.js';
import type { DhwScenarioAttachment } from '../dhw/types.js';

/** Default smart-controller settings aligned with ComparisonEngine integration tests. */
const DEFAULT_HEATING_CONFIG: HeatingConfig = {
  comfortBandC: 1.0,
  minRuntimeMinutes: 10,
  minOffTimeMinutes: 5,
  nightSetback: { enabled: false, startHour: 23, endHour: 6, offsetC: 2, warmupMinutes: 90 },
};

/** Structural subset of `config/heat-pump.yaml` — fixed for deterministic benchmarks. */
export const BENCHMARK_HEAT_PUMP_CONFIG: HeatPumpConfig = {
  copTable: [
    {
      source: 0,
      points: [
        { flow: 35, cop: 4.2, outputKW: 4.8 },
        { flow: 45, cop: 3.3, outputKW: 4.5 },
        { flow: 55, cop: 2.6, outputKW: 4.3 },
      ],
    },
    {
      source: -5,
      points: [
        { flow: 35, cop: 3.5, outputKW: 4.4 },
        { flow: 45, cop: 2.8, outputKW: 4.2 },
        { flow: 55, cop: 2.2, outputKW: 4.0 },
      ],
    },
    {
      source: 5,
      points: [
        { flow: 35, cop: 4.8, outputKW: 5.0 },
        { flow: 45, cop: 3.7, outputKW: 4.8 },
        { flow: 55, cop: 2.9, outputKW: 4.6 },
      ],
    },
  ],
  weatherCompensation: [
    { outdoor: -25, flow: 42 },
    { outdoor: -15, flow: 38 },
    { outdoor: -5, flow: 35 },
    { outdoor: 0, flow: 33 },
    { outdoor: 5, flow: 31 },
    { outdoor: 10, flow: 29 },
    { outdoor: 15, flow: 27 },
    { outdoor: 18, flow: 25 },
  ],
  groundLoop: {
    estimatedSourceTempC: {
      jan: -1,
      feb: -2,
      mar: -1,
      apr: 2,
      may: 6,
      jun: 10,
      jul: 12,
      aug: 11,
      sep: 8,
      oct: 5,
      nov: 2,
      dec: 0,
    },
  },
  capacity: {
    nominalHeatingKW: 4.8,
    minHeatingKW: 4.8,
    maxHeatingKW: 4.8,
  },
  operatingLimits: {
    minRuntimeMinutes: 10,
    minOffTimeMinutes: 5,
  },
};

function mergeHeatingConfig(over?: Partial<HeatingConfig>): HeatingConfig {
  if (!over) {
    return {
      ...DEFAULT_HEATING_CONFIG,
      nightSetback: { ...DEFAULT_HEATING_CONFIG.nightSetback! },
    };
  }
  return {
    ...DEFAULT_HEATING_CONFIG,
    ...over,
    nightSetback: over.nightSetback
      ? { ...DEFAULT_HEATING_CONFIG.nightSetback!, ...over.nightSetback }
      : { ...DEFAULT_HEATING_CONFIG.nightSetback! },
  };
}

/** Faster MPC profile for benchmark runs (library default is still 12h horizon, 4-step prefix, 30min steps). */
export const BENCHMARK_MPC_PLANNER_OVERRIDES: Partial<MpcPlannerConfig> = {
  horizonHours: 6,
  stepMinutes: 30,
  prefixSteps: 3,
};

/**
 * Builds the same comparison stack as integration tests, with optional heating overrides per scenario.
 */
export function createBenchmarkComparisonEngine(
  configOverrides?: Partial<HeatingConfig>,
  dhw?: DhwScenarioAttachment,
): ComparisonEngine {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const naiveController = new NaiveController();
  const forecastAware = new ForecastAwareController(
    heatPumpModel,
    thermalModel,
    mergeHeatingConfig(configOverrides),
  );
  return new ComparisonEngine(
    thermalModel,
    heatPumpModel,
    createDefaultBaselinePolicy(naiveController),
    createDefaultSmartPolicy(forecastAware),
    { locationLabel: 'Benchmark / UTC', dhw },
  );
}

/**
 * Same stack as {@link createBenchmarkComparisonEngine} but the smart track runs {@link createDefaultMpcPolicy}.
 * `configOverrides` is accepted for API symmetry with the heuristic factory (MPC v1 does not apply night setback yet).
 */
export function createBenchmarkMpcComparisonEngine(
  _configOverrides?: Partial<HeatingConfig>,
  dhw?: DhwScenarioAttachment,
): ComparisonEngine {
  const heatPumpModel = new HeatPumpModel(BENCHMARK_HEAT_PUMP_CONFIG);
  const thermalModel = new ThermalModel(heatPumpModel);
  const naiveController = new NaiveController();
  return new ComparisonEngine(
    thermalModel,
    heatPumpModel,
    createDefaultBaselinePolicy(naiveController),
    createDefaultMpcPolicy({ thermalModel, heatPumpModel }, BENCHMARK_MPC_PLANNER_OVERRIDES),
    { locationLabel: 'Benchmark MPC smart / UTC', dhw },
  );
}

export function cloneRooms(rooms: Room[]): Room[] {
  return JSON.parse(JSON.stringify(rooms)) as Room[];
}
