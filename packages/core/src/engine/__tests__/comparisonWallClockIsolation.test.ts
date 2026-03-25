/**
 * Comparison / benchmark paths must not depend on ambient wall clock for metrics.
 */
process.env.TZ = 'UTC';

import { describe, it, expect, vi } from 'vitest';
import { nordPoolProvider } from '@hc/forecast';
import type { PricePoint } from '@hc/forecast';
import { createBenchmarkComparisonEngine } from '../../benchmark/engineFactory.js';
import { scenarioFlatPriceDay } from '../../benchmark/scenarios/index.js';
import { runBenchmarkScenario } from '../../benchmark/runner.js';

describe('ComparisonEngine wall-clock isolation', () => {
  it('flat_price_day benchmark metrics are identical for different Date.now values', async () => {
    const engine = createBenchmarkComparisonEngine(scenarioFlatPriceDay.configOverrides);
    const spy = vi.spyOn(Date, 'now');
    spy.mockReturnValue(1_700_000_000_000);
    const a = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    spy.mockReturnValue(2_100_000_000_000);
    const b = await runBenchmarkScenario(scenarioFlatPriceDay, engine);
    spy.mockRestore();
    expect(b.metrics).toEqual(a.metrics);
  });
});

describe('NordPoolProvider.getPriceAt hour boundaries', () => {
  it('selects the latest price point with timestamp <= query time', () => {
    const t0 = new Date('2026-01-14T10:00:00.000Z');
    const t1 = new Date('2026-01-14T11:00:00.000Z');
    const prices: PricePoint[] = [
      {
        timestamp: t0,
        priceEurMwh: 100,
        priceEurKwh: 0.1,
        isCheap: false,
        isExpensive: false,
      },
      {
        timestamp: t1,
        priceEurMwh: 200,
        priceEurKwh: 0.2,
        isCheap: false,
        isExpensive: false,
      },
    ];

    expect(nordPoolProvider.getPriceAt(prices, new Date('2026-01-14T10:59:59.000Z'))?.priceEurKwh).toBe(
      0.1,
    );
    expect(nordPoolProvider.getPriceAt(prices, new Date('2026-01-14T11:00:00.000Z'))?.priceEurKwh).toBe(
      0.2,
    );
  });
});
