import { describe, expect, it } from 'vitest';
import {
  buildDhwBenchmarkReport,
  DHW_BENCHMARK_REPORT_SCHEMA_VERSION,
  formatDhwBenchmarkMarkdown,
} from '../dhwBenchmarkReport.js';
import type { BenchmarkEvaluationMetrics, BenchmarkScenario, BenchmarkScenarioResultFile } from '../types.js';
import { BENCHMARK_SCHEMA_VERSION } from '../types.js';

function m(
  over: Partial<BenchmarkEvaluationMetrics> & Pick<BenchmarkEvaluationMetrics, 'policyLabel'>,
): BenchmarkEvaluationMetrics {
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId: 'x',
    policyLabel: over.policyLabel,
    totalCostEur: over.totalCostEur ?? 1,
    energyConsumedKWh: over.energyConsumedKWh ?? 5,
    energyProducedKWh: over.energyProducedKWh ?? 18,
    runtimeMinutes: over.runtimeMinutes ?? 100,
    cycleCount: over.cycleCount ?? 2,
    avgCOP: over.avgCOP ?? 3.6,
    avgFlowTempC: over.avgFlowTempC ?? 35,
    comfortViolationMinutes: over.comfortViolationMinutes ?? 0,
    degreeHoursBelowTarget: over.degreeHoursBelowTarget ?? 1,
    maxUndershootC: over.maxUndershootC ?? 0.5,
    maxOvershootC: over.maxOvershootC ?? 2,
    expensiveHourConsumptionKWh: over.expensiveHourConsumptionKWh ?? 0,
    cheapHourConsumptionKWh: over.cheapHourConsumptionKWh ?? 0,
    avgPaidPriceEurKWh: over.avgPaidPriceEurKWh ?? 0.1,
    ...over,
  };
}

const stubScenario: BenchmarkScenario = {
  id: 'dhw_test_scenario',
  description: 'stub',
  dtMinutes: 15,
  horizonHours: 24,
  startTime: new Date('2026-01-01T00:00:00.000Z'),
  rooms: [],
  weatherForecast: [],
  priceForecast: [],
  dhw: { tank: {} as never, drawProfile: { windows: [] } },
};

describe('buildDhwBenchmarkReport', () => {
  it('produces stable schema version and expected top-level keys', () => {
    const heatingOnly: BenchmarkScenarioResultFile = {
      schemaVersion: BENCHMARK_SCHEMA_VERSION,
      scenarioId: stubScenario.id,
      description: 'stub',
      horizonHours: 24,
      dtMinutes: 15,
      startTimeIso: '2026-01-01T00:00:00.000Z',
      metrics: {
        naive: m({ policyLabel: 'naive', totalCostEur: 2, energyConsumedKWh: 10 }),
        smart: m({ policyLabel: 'smart', totalCostEur: 1.5, energyConsumedKWh: 8 }),
      },
    };
    const withDhw: BenchmarkScenarioResultFile = {
      ...heatingOnly,
      metrics: {
        naive: m({
          policyLabel: 'naive',
          totalCostEur: 3,
          energyConsumedKWh: 12,
          dhwEnergyConsumedKWh: 2,
          dhwTotalCostEur: 0.4,
          dhwHeatingExpensiveHourKWh: 1,
          dhwComfortViolationMinutes: 0,
          dhwHeatingRuntimeMinutes: 60,
          dhwTempEndC: 50,
          dhwDeferredDueToCheapWindowCount: 0,
          dhwForcedDueToLowReserveCount: 1,
        }),
        smart: m({
          policyLabel: 'smart',
          totalCostEur: 2.7,
          energyConsumedKWh: 11,
          dhwEnergyConsumedKWh: 2,
          dhwTotalCostEur: 0.32,
          dhwHeatingExpensiveHourKWh: 0.5,
          dhwComfortViolationMinutes: 0,
          dhwHeatingRuntimeMinutes: 60,
          dhwTempEndC: 50,
          dhwDeferredDueToCheapWindowCount: 4,
          dhwForcedDueToLowReserveCount: 0,
        }),
      },
    };

    const report = buildDhwBenchmarkReport([
      { scenario: stubScenario, heatingOnly, withDhw },
    ]);

    expect(report.schemaVersion).toBe(DHW_BENCHMARK_REPORT_SCHEMA_VERSION);
    expect(report.scenarios).toHaveLength(1);
    const row = report.scenarios[0]!;
    expect(row.scenarioId).toBe('dhw_test_scenario');
    expect(row.heatingOnly.smart.totalCostEur).toBe(1.5);
    expect(row.withDhw.smart.dhwDeferredDueToCheapWindowCount).toBe(4);
    expect(row.deltas.smartDhwVsNaiveDhw.dhwTotalCostEur).toBeCloseTo(-0.08, 5);
    expect(row.deltas.smartWithDhwVsHeatingOnlySmart.totalCostEur).toBeCloseTo(1.2, 5);
  });

  it('markdown contains scenario id and delta headings', () => {
    const heatingOnly: BenchmarkScenarioResultFile = {
      schemaVersion: BENCHMARK_SCHEMA_VERSION,
      scenarioId: 'z',
      description: 'stub',
      horizonHours: 24,
      dtMinutes: 15,
      startTimeIso: '2026-01-01T00:00:00.000Z',
      metrics: {
        naive: m({ policyLabel: 'naive' }),
        smart: m({ policyLabel: 'smart' }),
      },
    };
    const withDhw: BenchmarkScenarioResultFile = {
      ...heatingOnly,
      metrics: {
        naive: m({
          policyLabel: 'naive',
          dhwEnergyConsumedKWh: 1,
          dhwTotalCostEur: 0.1,
          dhwHeatingExpensiveHourKWh: 0.5,
          dhwComfortViolationMinutes: 0,
          dhwHeatingRuntimeMinutes: 30,
          dhwTempEndC: 49,
          dhwDeferredDueToCheapWindowCount: 0,
          dhwForcedDueToLowReserveCount: 0,
        }),
        smart: m({
          policyLabel: 'smart',
          dhwEnergyConsumedKWh: 1,
          dhwTotalCostEur: 0.09,
          dhwHeatingExpensiveHourKWh: 0.4,
          dhwComfortViolationMinutes: 0,
          dhwHeatingRuntimeMinutes: 30,
          dhwTempEndC: 49,
          dhwDeferredDueToCheapWindowCount: 2,
          dhwForcedDueToLowReserveCount: 0,
        }),
      },
    };
    const md = formatDhwBenchmarkMarkdown(
      buildDhwBenchmarkReport([{ scenario: { ...stubScenario, id: 'z' }, heatingOnly, withDhw }]),
    );
    expect(md).toContain('### z');
    expect(md).toContain('Smart DHW vs naive DHW');
    expect(md).toContain('Heuristic value');
  });
});
