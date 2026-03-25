import type { BenchmarkScenario } from './types.js';

/** Clone scenario without DHW attachment (same id — for heating-only baseline runs). */
export function scenarioWithoutDhw(scenario: BenchmarkScenario): BenchmarkScenario {
  const { dhw: _dhw, ...rest } = scenario;
  return rest;
}

export function isDhwBenchmarkScenario(scenario: BenchmarkScenario): boolean {
  return scenario.dhw !== undefined;
}
