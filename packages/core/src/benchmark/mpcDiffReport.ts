/**
 * Heuristic smart vs MPC smart comparison artifacts for `benchmark:mpc`.
 * Pure reporting — no controller changes.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BenchmarkEvaluationMetrics,
  BenchmarkScenario,
  BenchmarkScenarioResultFile,
} from './types.js';
import { stableStringify } from './stableJson.js';

export const MPC_DIFF_REPORT_SCHEMA_VERSION = '1.0.0' as const;

/** KPIs compared in the MPC diff report (subset of {@link BenchmarkEvaluationMetrics}). */
export const MPC_DIFF_METRIC_KEYS = [
  'totalCostEur',
  'energyConsumedKWh',
  'comfortViolationMinutes',
  'degreeHoursBelowTarget',
  'maxUndershootC',
  'maxOvershootC',
  'cycleCount',
  'runtimeMinutes',
  'avgFlowTempC',
] as const satisfies ReadonlyArray<keyof BenchmarkEvaluationMetrics>;

export type MpcDiffMetricKey = (typeof MPC_DIFF_METRIC_KEYS)[number];

export type MpcDiffMetricRow = {
  key: MpcDiffMetricKey;
  heuristicSmart: number;
  mpcSmart: number;
  /** mpcSmart − heuristicSmart */
  absoluteDelta: number;
  /** Percent change vs heuristic when denominator is meaningful; else null. */
  percentDelta: number | null;
};

export type MpcDiffScenarioRow = {
  scenarioId: string;
  description: string;
  /** Same naive track as heuristic run (identical to MPC run naive in practice). */
  naive: Pick<
    BenchmarkEvaluationMetrics,
    | 'totalCostEur'
    | 'energyConsumedKWh'
    | 'comfortViolationMinutes'
    | 'degreeHoursBelowTarget'
    | 'maxUndershootC'
    | 'maxOvershootC'
    | 'cycleCount'
    | 'runtimeMinutes'
    | 'avgFlowTempC'
  >;
  metrics: MpcDiffMetricRow[];
};

export type MpcDiffReport = {
  schemaVersion: typeof MPC_DIFF_REPORT_SCHEMA_VERSION;
  generatedAtIso: string;
  scenarios: MpcDiffScenarioRow[];
};

function pickNaiveSnapshot(m: BenchmarkEvaluationMetrics): MpcDiffScenarioRow['naive'] {
  return {
    totalCostEur: m.totalCostEur,
    energyConsumedKWh: m.energyConsumedKWh,
    comfortViolationMinutes: m.comfortViolationMinutes,
    degreeHoursBelowTarget: m.degreeHoursBelowTarget,
    maxUndershootC: m.maxUndershootC,
    maxOvershootC: m.maxOvershootC,
    cycleCount: m.cycleCount,
    runtimeMinutes: m.runtimeMinutes,
    avgFlowTempC: m.avgFlowTempC,
  };
}

export function percentDelta(heuristic: number, mpc: number): number | null {
  if (!Number.isFinite(heuristic) || !Number.isFinite(mpc)) return null;
  const ah = Math.abs(heuristic);
  if (ah < 1e-12) {
    return Math.abs(mpc) < 1e-12 ? null : null;
  }
  return ((mpc - heuristic) / heuristic) * 100;
}

export function buildMpcDiffScenarioRow(
  scenario: BenchmarkScenario,
  heuristicResult: BenchmarkScenarioResultFile,
  mpcResult: BenchmarkScenarioResultFile,
): MpcDiffScenarioRow {
  const h = heuristicResult.metrics.smart;
  const m = mpcResult.metrics.smart;
  const metrics: MpcDiffMetricRow[] = [];

  for (const key of MPC_DIFF_METRIC_KEYS) {
    const heuristicSmart = h[key];
    const mpcSmart = m[key];
    const absoluteDelta = mpcSmart - heuristicSmart;
    metrics.push({
      key,
      heuristicSmart,
      mpcSmart,
      absoluteDelta,
      percentDelta: percentDelta(heuristicSmart, mpcSmart),
    });
  }

  return {
    scenarioId: scenario.id,
    description: scenario.description,
    naive: pickNaiveSnapshot(heuristicResult.metrics.naive),
    metrics,
  };
}

export function buildMpcDiffReport(
  scenarios: BenchmarkScenario[],
  pairs: Array<{ heuristic: BenchmarkScenarioResultFile; mpc: BenchmarkScenarioResultFile }>,
  generatedAt: Date = new Date(),
): MpcDiffReport {
  if (scenarios.length !== pairs.length) {
    throw new Error('mpc diff: scenarios and pairs length mismatch');
  }
  return {
    schemaVersion: MPC_DIFF_REPORT_SCHEMA_VERSION,
    generatedAtIso: generatedAt.toISOString(),
    scenarios: scenarios.map((s, i) => buildMpcDiffScenarioRow(s, pairs[i]!.heuristic, pairs[i]!.mpc)),
  };
}

function fmt(n: number, digits: number): string {
  return n.toFixed(digits);
}

function fmtPct(p: number | null): string {
  if (p === null) return '—';
  return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
}

/** Human-readable markdown: summary table + per-scenario KPI tables. */
export function formatMpcDiffMarkdown(report: MpcDiffReport): string {
  const lines: string[] = [];
  lines.push('# Heuristic smart vs MPC smart — benchmark diff');
  lines.push('');
  lines.push(`**Schema:** \`${report.schemaVersion}\`  **Generated:** ${report.generatedAtIso}`);
  lines.push('');
  lines.push('## Summary (cost & energy)');
  lines.push('');
  lines.push('| Scenario | Heuristic € | MPC € | Δ € | Δ% | Heur kWh | MPC kWh | Δ kWh |');
  lines.push('|----------|------------:|------:|----:|---:|---------:|--------:|------:|');

  for (const row of report.scenarios) {
    const cost = row.metrics.find((x) => x.key === 'totalCostEur')!;
    const kwh = row.metrics.find((x) => x.key === 'energyConsumedKWh')!;
    lines.push(
      `| ${row.scenarioId} | ${fmt(cost.heuristicSmart, 4)} | ${fmt(cost.mpcSmart, 4)} | ${cost.absoluteDelta >= 0 ? '+' : ''}${fmt(cost.absoluteDelta, 4)} | ${fmtPct(cost.percentDelta)} | ${fmt(kwh.heuristicSmart, 3)} | ${fmt(kwh.mpcSmart, 3)} | ${kwh.absoluteDelta >= 0 ? '+' : ''}${fmt(kwh.absoluteDelta, 3)} |`,
    );
  }

  for (const row of report.scenarios) {
    lines.push('');
    lines.push(`## ${row.scenarioId}`);
    lines.push('');
    lines.push(`*${row.description}*`);
    lines.push('');
    lines.push('### Naive (reference)');
    lines.push('');
    lines.push('| Metric | Value |');
    lines.push('|--------|------:|');
    lines.push(`| totalCostEur | ${fmt(row.naive.totalCostEur, 4)} |`);
    lines.push(`| energyConsumedKWh | ${fmt(row.naive.energyConsumedKWh, 3)} |`);
    lines.push(`| comfortViolationMinutes | ${row.naive.comfortViolationMinutes} |`);
    lines.push(`| degreeHoursBelowTarget | ${fmt(row.naive.degreeHoursBelowTarget, 3)} |`);
    lines.push(`| maxUndershootC | ${fmt(row.naive.maxUndershootC, 3)} |`);
    lines.push(`| maxOvershootC | ${fmt(row.naive.maxOvershootC, 3)} |`);
    lines.push(`| cycleCount | ${row.naive.cycleCount} |`);
    lines.push(`| runtimeMinutes | ${row.naive.runtimeMinutes} |`);
    lines.push(`| avgFlowTempC | ${fmt(row.naive.avgFlowTempC, 3)} |`);
    lines.push('');
    lines.push('### Heuristic smart vs MPC smart');
    lines.push('');
    lines.push('| Metric | Heuristic smart | MPC smart | Δ | Δ% |');
    lines.push('|--------|----------------:|----------:|--:|---:|');
    for (const m of row.metrics) {
      const d =
        m.key === 'cycleCount' || m.key === 'comfortViolationMinutes' || m.key === 'runtimeMinutes'
          ? 0
          : m.key === 'totalCostEur'
            ? 4
            : 3;
      lines.push(
        `| ${m.key} | ${fmt(m.heuristicSmart, d)} | ${fmt(m.mpcSmart, d)} | ${m.absoluteDelta >= 0 ? '+' : ''}${fmt(m.absoluteDelta, d)} | ${fmtPct(m.percentDelta)} |`,
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

export async function writeMpcDiffArtifacts(
  report: MpcDiffReport,
  repoRoot: string,
): Promise<{ jsonPath: string; mdPath: string }> {
  const dir = join(repoRoot, 'artifacts', 'benchmarks', 'mpc-diff');
  await mkdir(dir, { recursive: true });
  const jsonPath = join(dir, 'index.json');
  const mdPath = join(dir, 'index.md');
  await writeFile(jsonPath, stableStringify(report), 'utf8');
  await writeFile(mdPath, formatMpcDiffMarkdown(report), 'utf8');
  return { jsonPath, mdPath };
}
