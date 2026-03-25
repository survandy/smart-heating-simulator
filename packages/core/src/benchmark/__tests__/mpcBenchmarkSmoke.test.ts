import { describe, expect, it } from 'vitest';
import { createBenchmarkMpcComparisonEngine } from '../engineFactory.js';
import { runBenchmarkScenario } from '../runner.js';
import { scenarioFlatPriceDay } from '../scenarios/index.js';
import type { BenchmarkScenario } from '../types.js';

/** Short slice of a registered scenario so the smoke test stays fast. */
function miniScenario(base: BenchmarkScenario, horizonHours: number): BenchmarkScenario {
  return {
    ...base,
    horizonHours,
    priceForecast: base.priceForecast.slice(0, horizonHours),
  };
}

describe('MPC benchmark smoke', () => {
  it(
    'runs a shortened flat-price scenario with the MPC comparison engine',
    async () => {
      const engine = createBenchmarkMpcComparisonEngine();
      const scenario = miniScenario(scenarioFlatPriceDay, 8);
      const result = await runBenchmarkScenario(scenario, engine);
      expect(result.metrics.smart.totalCostEur).toBeGreaterThanOrEqual(0);
      expect(result.metrics.smart.energyConsumedKWh).toBeGreaterThan(0);
      expect(result.metrics.smart.degreeHoursBelowTarget).toBeGreaterThanOrEqual(0);
    },
    60_000,
  );
});
