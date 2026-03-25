import { describe, expect, it } from 'vitest';
import type {
  BenchmarkEvaluationMetrics,
  BenchmarkScenario,
  BenchmarkScenarioResultFile,
} from '../types.js';
import { BENCHMARK_SCHEMA_VERSION } from '../types.js';
import {
  MPC_DIFF_METRIC_KEYS,
  MPC_DIFF_REPORT_SCHEMA_VERSION,
  buildMpcDiffReport,
  buildMpcDiffScenarioRow,
  formatMpcDiffMarkdown,
  percentDelta,
} from '../mpcDiffReport.js';

function baseMetrics(over: Partial<BenchmarkEvaluationMetrics>): BenchmarkEvaluationMetrics {
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId: 'x',
    policyLabel: 'smart',
    totalCostEur: 1,
    energyConsumedKWh: 10,
    energyProducedKWh: 40,
    runtimeMinutes: 100,
    cycleCount: 2,
    avgCOP: 4,
    avgFlowTempC: 30,
    comfortViolationMinutes: 0,
    degreeHoursBelowTarget: 5,
    maxUndershootC: 0.5,
    maxOvershootC: 2,
    expensiveHourConsumptionKWh: 0,
    cheapHourConsumptionKWh: 10,
    avgPaidPriceEurKWh: 0.1,
    ...over,
  };
}

function resultFile(
  naive: ReturnType<typeof baseMetrics>,
  smart: ReturnType<typeof baseMetrics>,
): BenchmarkScenarioResultFile {
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId: 'test_scenario',
    description: 'Test',
    horizonHours: 24,
    dtMinutes: 15,
    startTimeIso: '2025-01-01T00:00:00.000Z',
    metrics: { naive, smart },
  };
}

const stubScenario: BenchmarkScenario = {
  id: 'test_scenario',
  description: 'Test scenario',
  dtMinutes: 15,
  horizonHours: 24,
  startTime: new Date('2025-01-01T00:00:00.000Z'),
  rooms: [],
  weatherForecast: [],
  priceForecast: [],
};

describe('mpcDiffReport', () => {
  it('percentDelta is null when heuristic is ~0', () => {
    expect(percentDelta(0, 0)).toBeNull();
    expect(percentDelta(1e-15, 0)).toBeNull();
  });

  it('percentDelta matches (mpc−h)/h×100', () => {
    expect(percentDelta(100, 80)).toBeCloseTo(-20, 5);
    expect(percentDelta(4, 5)).toBeCloseTo(25, 5);
  });

  it('buildMpcDiffScenarioRow includes all metric keys in stable order', () => {
    const h = resultFile(
      baseMetrics({ policyLabel: 'naive', totalCostEur: 2 }),
      baseMetrics({ policyLabel: 'smart', totalCostEur: 1, energyConsumedKWh: 8, cycleCount: 3 }),
    );
    const m = resultFile(
      baseMetrics({ policyLabel: 'naive', totalCostEur: 2 }),
      baseMetrics({ policyLabel: 'smart', totalCostEur: 0.9, energyConsumedKWh: 7, cycleCount: 4 }),
    );
    const row = buildMpcDiffScenarioRow(stubScenario, h, m);
    expect(row.scenarioId).toBe('test_scenario');
    expect(row.naive.totalCostEur).toBe(2);
    expect(row.metrics.map((r) => r.key)).toEqual([...MPC_DIFF_METRIC_KEYS]);
    const cost = row.metrics.find((x) => x.key === 'totalCostEur')!;
    expect(cost.heuristicSmart).toBe(1);
    expect(cost.mpcSmart).toBe(0.9);
    expect(cost.absoluteDelta).toBeCloseTo(-0.1, 6);
    expect(cost.percentDelta).toBeCloseTo(-10, 5);
  });

  it('buildMpcDiffReport uses fixed schema version', () => {
    const h = resultFile(baseMetrics({ policyLabel: 'naive' }), baseMetrics({ policyLabel: 'smart' }));
    const m = resultFile(baseMetrics({ policyLabel: 'naive' }), baseMetrics({ policyLabel: 'smart', cycleCount: 9 }));
    const report = buildMpcDiffReport([stubScenario], [{ heuristic: h, mpc: m }], new Date('2025-03-01T12:00:00.000Z'));
    expect(report.schemaVersion).toBe(MPC_DIFF_REPORT_SCHEMA_VERSION);
    expect(report.generatedAtIso).toBe('2025-03-01T12:00:00.000Z');
    expect(report.scenarios).toHaveLength(1);
    expect(report.scenarios[0]!.metrics).toHaveLength(MPC_DIFF_METRIC_KEYS.length);
  });

  it('formatMpcDiffMarkdown includes required sections and metric names', () => {
    const h = resultFile(baseMetrics({ policyLabel: 'naive' }), baseMetrics({ policyLabel: 'smart' }));
    const m = resultFile(baseMetrics({ policyLabel: 'naive' }), baseMetrics({ policyLabel: 'smart' }));
    const report = buildMpcDiffReport([stubScenario], [{ heuristic: h, mpc: m }]);
    const md = formatMpcDiffMarkdown(report);
    expect(md).toContain('# Heuristic smart vs MPC smart');
    expect(md).toContain('## Summary (cost & energy)');
    expect(md).toContain('### Naive (reference)');
    expect(md).toContain('### Heuristic smart vs MPC smart');
    for (const k of MPC_DIFF_METRIC_KEYS) {
      expect(md).toContain(k);
    }
  });
});
