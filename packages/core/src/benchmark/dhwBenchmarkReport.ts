/**
 * DHW-focused benchmark summary: heating-only baseline vs naive DHW vs smart DHW heuristic.
 * Pure reporting — no controller changes.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BenchmarkEvaluationMetrics, BenchmarkScenario, BenchmarkScenarioResultFile } from './types.js';
import { stableStringify } from './stableJson.js';

export const DHW_BENCHMARK_REPORT_SCHEMA_VERSION = '1.0.0' as const;

/** Subset of metrics for space-heating-only rows (no DHW fields). */
export type HeatingOnlyMetricsSlice = Pick<
  BenchmarkEvaluationMetrics,
  | 'totalCostEur'
  | 'energyConsumedKWh'
  | 'comfortViolationMinutes'
  | 'avgPaidPriceEurKWh'
>;

/** DHW-relevant slice when DHW is enabled. */
export type DhwMetricsSlice = Pick<
  BenchmarkEvaluationMetrics,
  | 'totalCostEur'
  | 'energyConsumedKWh'
  | 'comfortViolationMinutes'
  | 'avgPaidPriceEurKWh'
  | 'dhwComfortViolationMinutes'
  | 'dhwHeatingRuntimeMinutes'
  | 'dhwEnergyConsumedKWh'
  | 'dhwHeatingExpensiveHourKWh'
  | 'dhwTempEndC'
  | 'dhwTotalCostEur'
  | 'dhwDeferredDueToCheapWindowCount'
  | 'dhwForcedDueToLowReserveCount'
>;

export type DhwBenchmarkScenarioRow = {
  scenarioId: string;
  description: string;
  tags?: string[];
  /** Same rooms/weather/prices; DHW layer disabled. */
  heatingOnly: {
    naive: HeatingOnlyMetricsSlice;
    smart: HeatingOnlyMetricsSlice;
  };
  /** Full system with DHW on each track. */
  withDhw: {
    naive: DhwMetricsSlice;
    smart: DhwMetricsSlice;
  };
  deltas: {
    /** Smart DHW heuristic vs naive DHW thermostat (same space-heating policies on each track). */
    smartDhwVsNaiveDhw: {
      totalCostEur: number;
      energyConsumedKWh: number;
      dhwEnergyConsumedKWh: number;
      dhwTotalCostEur: number;
      dhwHeatingExpensiveHourKWh: number;
      dhwComfortViolationMinutes: number;
      dhwHeatingRuntimeMinutes: number;
    };
    /** Smart track: adding DHW on top of space heating vs heating-only smart. */
    smartWithDhwVsHeatingOnlySmart: {
      totalCostEur: number;
      energyConsumedKWh: number;
    };
  };
};

export type DhwBenchmarkReport = {
  schemaVersion: typeof DHW_BENCHMARK_REPORT_SCHEMA_VERSION;
  generatedAtIso: string;
  scenarios: DhwBenchmarkScenarioRow[];
};

function pickHeatingOnly(m: BenchmarkEvaluationMetrics): HeatingOnlyMetricsSlice {
  return {
    totalCostEur: m.totalCostEur,
    energyConsumedKWh: m.energyConsumedKWh,
    comfortViolationMinutes: m.comfortViolationMinutes,
    avgPaidPriceEurKWh: m.avgPaidPriceEurKWh,
  };
}

function pickDhw(m: BenchmarkEvaluationMetrics): DhwMetricsSlice {
  return {
    totalCostEur: m.totalCostEur,
    energyConsumedKWh: m.energyConsumedKWh,
    comfortViolationMinutes: m.comfortViolationMinutes,
    avgPaidPriceEurKWh: m.avgPaidPriceEurKWh,
    dhwComfortViolationMinutes: m.dhwComfortViolationMinutes ?? 0,
    dhwHeatingRuntimeMinutes: m.dhwHeatingRuntimeMinutes ?? 0,
    dhwEnergyConsumedKWh: m.dhwEnergyConsumedKWh ?? 0,
    dhwHeatingExpensiveHourKWh: m.dhwHeatingExpensiveHourKWh ?? 0,
    dhwTempEndC: m.dhwTempEndC ?? 0,
    dhwTotalCostEur: m.dhwTotalCostEur ?? 0,
    dhwDeferredDueToCheapWindowCount: m.dhwDeferredDueToCheapWindowCount ?? 0,
    dhwForcedDueToLowReserveCount: m.dhwForcedDueToLowReserveCount ?? 0,
  };
}

export function buildDhwBenchmarkReport(
  triples: Array<{
    scenario: BenchmarkScenario;
    heatingOnly: BenchmarkScenarioResultFile;
    withDhw: BenchmarkScenarioResultFile;
  }>,
): DhwBenchmarkReport {
  const scenarios: DhwBenchmarkScenarioRow[] = triples.map(({ scenario, heatingOnly, withDhw }) => {
    const hn = heatingOnly.metrics.naive;
    const hs = heatingOnly.metrics.smart;
    const dn = withDhw.metrics.naive;
    const ds = withDhw.metrics.smart;

    return {
      scenarioId: scenario.id,
      description: scenario.description,
      tags: scenario.tags,
      heatingOnly: { naive: pickHeatingOnly(hn), smart: pickHeatingOnly(hs) },
      withDhw: { naive: pickDhw(dn), smart: pickDhw(ds) },
      deltas: {
        smartDhwVsNaiveDhw: {
          totalCostEur: round6(ds.totalCostEur - dn.totalCostEur),
          energyConsumedKWh: round6(ds.energyConsumedKWh - dn.energyConsumedKWh),
          dhwEnergyConsumedKWh: round6(
            (ds.dhwEnergyConsumedKWh ?? 0) - (dn.dhwEnergyConsumedKWh ?? 0),
          ),
          dhwTotalCostEur: round6((ds.dhwTotalCostEur ?? 0) - (dn.dhwTotalCostEur ?? 0)),
          dhwHeatingExpensiveHourKWh: round6(
            (ds.dhwHeatingExpensiveHourKWh ?? 0) - (dn.dhwHeatingExpensiveHourKWh ?? 0),
          ),
          dhwComfortViolationMinutes: round6(
            (ds.dhwComfortViolationMinutes ?? 0) - (dn.dhwComfortViolationMinutes ?? 0),
          ),
          dhwHeatingRuntimeMinutes: round6(
            (ds.dhwHeatingRuntimeMinutes ?? 0) - (dn.dhwHeatingRuntimeMinutes ?? 0),
          ),
        },
        smartWithDhwVsHeatingOnlySmart: {
          totalCostEur: round6(ds.totalCostEur - hs.totalCostEur),
          energyConsumedKWh: round6(ds.energyConsumedKWh - hs.energyConsumedKWh),
        },
      },
    };
  });

  return {
    schemaVersion: DHW_BENCHMARK_REPORT_SCHEMA_VERSION,
    generatedAtIso: new Date().toISOString(),
    scenarios,
  };
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function formatDhwBenchmarkMarkdown(report: DhwBenchmarkReport): string {
  const lines: string[] = [
    '# DHW benchmark summary',
    '',
    `**Schema:** \`${report.schemaVersion}\`  **Generated:** ${report.generatedAtIso}`,
    '',
    'Space heating uses the same naive vs smart policies as the main benchmark; DHW is naive thermostat on the naive track and the price-aware heuristic on the smart track.',
    '',
    '## Per scenario',
    '',
  ];

  for (const row of report.scenarios) {
    lines.push(`### ${row.scenarioId}`);
    lines.push('');
    lines.push(`*${row.description}*`);
    lines.push('');
    lines.push('#### Heating only (no DHW layer)');
    lines.push('');
    lines.push('| | Naive € | Smart € | Smart kWh |');
    lines.push('|--|--------:|--------:|----------:|');
    lines.push(
      `| Space heating | ${row.heatingOnly.naive.totalCostEur.toFixed(4)} | ${row.heatingOnly.smart.totalCostEur.toFixed(4)} | ${row.heatingOnly.smart.energyConsumedKWh.toFixed(3)} |`,
    );
    lines.push('');
    lines.push('#### With DHW (total system)');
    lines.push('');
    lines.push(
      '| Track | Total € | Total kWh | DHW kWh | DHW € (approx) | DHW kWh expensive | DHW runtime min | DHW comfort viol min | defer steps | force steps |',
    );
    lines.push(
      '|-------|--------:|----------:|--------:|---------------:|------------------:|----------------:|---------------------:|------------:|------------:|',
    );
    const n = row.withDhw.naive;
    const sm = row.withDhw.smart;
    lines.push(
      `| Naive+DHW | ${n.totalCostEur.toFixed(4)} | ${n.energyConsumedKWh.toFixed(3)} | ${(n.dhwEnergyConsumedKWh ?? 0).toFixed(3)} | ${(n.dhwTotalCostEur ?? 0).toFixed(4)} | ${(n.dhwHeatingExpensiveHourKWh ?? 0).toFixed(3)} | ${n.dhwHeatingRuntimeMinutes ?? 0} | ${n.dhwComfortViolationMinutes ?? 0} | ${n.dhwDeferredDueToCheapWindowCount ?? 0} | ${n.dhwForcedDueToLowReserveCount ?? 0} |`,
    );
    lines.push(
      `| Smart+DHW | ${sm.totalCostEur.toFixed(4)} | ${sm.energyConsumedKWh.toFixed(3)} | ${(sm.dhwEnergyConsumedKWh ?? 0).toFixed(3)} | ${(sm.dhwTotalCostEur ?? 0).toFixed(4)} | ${(sm.dhwHeatingExpensiveHourKWh ?? 0).toFixed(3)} | ${sm.dhwHeatingRuntimeMinutes ?? 0} | ${sm.dhwComfortViolationMinutes ?? 0} | ${sm.dhwDeferredDueToCheapWindowCount ?? 0} | ${sm.dhwForcedDueToLowReserveCount ?? 0} |`,
    );
    lines.push('');
    lines.push('#### Deltas');
    lines.push('');
    lines.push(
      '- **Smart DHW vs naive DHW** (smart track − naive track): total €, DHW kWh, DHW €, expensive-hour DHW kWh.',
    );
    lines.push(
      `  - Δ total €: **${row.deltas.smartDhwVsNaiveDhw.totalCostEur.toFixed(4)}**  Δ DHW kWh: ${row.deltas.smartDhwVsNaiveDhw.dhwEnergyConsumedKWh.toFixed(3)}  Δ DHW €: ${row.deltas.smartDhwVsNaiveDhw.dhwTotalCostEur.toFixed(4)}  Δ DHW expensive kWh: ${row.deltas.smartDhwVsNaiveDhw.dhwHeatingExpensiveHourKWh.toFixed(3)}`,
    );
    lines.push(
      '- **Smart with DHW vs heating-only smart**: incremental cost/energy of adding DHW to the smart stack.',
    );
    lines.push(
      `  - Δ total €: **${row.deltas.smartWithDhwVsHeatingOnlySmart.totalCostEur.toFixed(4)}**  Δ kWh: ${row.deltas.smartWithDhwVsHeatingOnlySmart.energyConsumedKWh.toFixed(3)}`,
    );
    lines.push('');
  }

  lines.push('## Heuristic value (ranked by Δ DHW €, smart vs naive DHW)');
  lines.push('');
  const ranked = [...report.scenarios].sort(
    (a, b) => a.deltas.smartDhwVsNaiveDhw.dhwTotalCostEur - b.deltas.smartDhwVsNaiveDhw.dhwTotalCostEur,
  );
  for (const r of ranked) {
    const d = r.deltas.smartDhwVsNaiveDhw;
    lines.push(
      `- **${r.scenarioId}**: Δ DHW € ${d.dhwTotalCostEur.toFixed(4)}  Δ DHW expensive kWh ${d.dhwHeatingExpensiveHourKWh.toFixed(3)}  (defer steps on smart: ${r.withDhw.smart.dhwDeferredDueToCheapWindowCount ?? 0})`,
    );
  }
  lines.push('');

  return lines.join('\n');
}

export async function writeDhwBenchmarkArtifacts(
  report: DhwBenchmarkReport,
  repoRoot: string,
): Promise<{ jsonPath: string; mdPath: string }> {
  const dir = join(repoRoot, 'artifacts', 'benchmarks', 'dhw-diff');
  await mkdir(dir, { recursive: true });
  const jsonPath = join(dir, 'index.json');
  const mdPath = join(dir, 'index.md');
  await writeFile(jsonPath, stableStringify(report), 'utf8');
  await writeFile(mdPath, formatDhwBenchmarkMarkdown(report), 'utf8');
  return { jsonPath, mdPath };
}
