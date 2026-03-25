process.env.TZ = 'UTC';

import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stableStringify } from '../stableJson.js';
import { runAllBenchmarks, runBenchmarkScenario } from '../runner.js';
import {
  scenarioCheapNightDhwDay,
  scenarioColdWeekWithDhw,
  scenarioFlatPriceDay,
  scenarioFlatPriceDhwDay,
  scenarioVolatilePriceDayWithDhw,
} from '../scenarios/index.js';
import type { BenchmarkScenario } from '../types.js';
import { BenchmarkScenarioValidationError, validateScenario } from '../validateScenario.js';
import { createBenchmarkComparisonEngine } from '../engineFactory.js';

describe('validateScenario', () => {
  it('rejects empty id', () => {
    const bad = { ...scenarioFlatPriceDay, id: '' };
    expect(() => validateScenario(bad)).toThrow(BenchmarkScenarioValidationError);
  });

  it('rejects insufficient price coverage vs horizon', () => {
    const bad: BenchmarkScenario = {
      ...scenarioFlatPriceDay,
      id: 'bad_prices',
      priceForecast: scenarioFlatPriceDay.priceForecast.slice(0, 5),
    };
    expect(() => validateScenario(bad)).toThrow(BenchmarkScenarioValidationError);
  });

  it('accepts new DHW benchmark scenarios', () => {
    for (const s of [
      scenarioFlatPriceDhwDay,
      scenarioCheapNightDhwDay,
      scenarioColdWeekWithDhw,
      scenarioVolatilePriceDayWithDhw,
    ]) {
      expect(() => validateScenario(s)).not.toThrow();
    }
  });
});

describe('benchmark runner', () => {
  let tmpDir: string | undefined;

  afterEach(async () => {
    if (tmpDir !== undefined) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  it('writes per-scenario JSON, index.json, and INDEX.md', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'hc-bench-'));
    await runAllBenchmarks({
      outDir: tmpDir,
      only: new Set(['flat_price_day']),
    });

    expect(existsSync(join(tmpDir, 'flat_price_day.json'))).toBe(true);
    expect(existsSync(join(tmpDir, 'index.json'))).toBe(true);
    expect(existsSync(join(tmpDir, 'INDEX.md'))).toBe(true);

    const raw = await readFile(join(tmpDir, 'index.json'), 'utf8');
    const idx = JSON.parse(raw) as { scenarios: { id: string }[] };
    expect(idx.scenarios).toHaveLength(1);
    expect(idx.scenarios[0]!.id).toBe('flat_price_day');
  });

  it('produces identical metrics when the same scenario runs twice (determinism)', async () => {
    const engine = createBenchmarkComparisonEngine(scenarioFlatPriceDay.configOverrides);
    const a = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    const b = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    expect(stableStringify(a.metrics)).toBe(stableStringify(b.metrics));
  });

  it('includes DHW metrics when scenario.dhw is set', async () => {
    const engine = createBenchmarkComparisonEngine(
      scenarioVolatilePriceDayWithDhw.configOverrides,
      scenarioVolatilePriceDayWithDhw.dhw,
    );
    const r = await runBenchmarkScenario(scenarioVolatilePriceDayWithDhw, engine);
    for (const policy of ['naive', 'smart'] as const) {
      const m = r.metrics[policy];
      expect(m.dhwComfortViolationMinutes).toBeDefined();
      expect(m.dhwHeatingRuntimeMinutes).toBeDefined();
      expect(m.dhwEnergyConsumedKWh).toBeDefined();
      expect(m.dhwHeatingExpensiveHourKWh).toBeDefined();
      expect(m.dhwTempEndC).toBeDefined();
      expect(m.dhwEnergyConsumedKWh).toBeGreaterThanOrEqual(0);
      expect(m.dhwTotalCostEur).toBeDefined();
      expect(m.dhwDeferredDueToCheapWindowCount).toBeDefined();
      expect(m.dhwForcedDueToLowReserveCount).toBeDefined();
    }
  });
});
