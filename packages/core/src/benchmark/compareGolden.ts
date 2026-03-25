import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BenchmarkEvaluationMetrics,
  BenchmarkPolicyLabel,
  BenchmarkScenarioResultFile,
} from './types.js';
import { BENCHMARK_SCHEMA_VERSION } from './types.js';
import type { GuardrailsConfig, PolicyGuardrails } from './guardrails.config.js';
import { stableStringify } from './stableJson.js';

export const GOLDEN_COMPARE_SCHEMA_VERSION = '1.0.0' as const;

/** Numeric metrics compared in diffs and guardrails (excludes ids / labels). */
export const BENCHMARK_METRIC_KEYS: readonly (keyof BenchmarkEvaluationMetrics)[] = [
  'totalCostEur',
  'energyConsumedKWh',
  'energyProducedKWh',
  'runtimeMinutes',
  'cycleCount',
  'avgCOP',
  'avgFlowTempC',
  'comfortViolationMinutes',
  'degreeHoursBelowTarget',
  'maxUndershootC',
  'maxOvershootC',
  'expensiveHourConsumptionKWh',
  'cheapHourConsumptionKWh',
  'avgPaidPriceEurKWh',
] as const;

export type MetricDiffEntry = {
  policy: BenchmarkPolicyLabel;
  metric: keyof BenchmarkEvaluationMetrics;
  golden: number;
  current: number;
  delta: number;
  /** `(current - golden) / |golden| * 100` when golden !== 0; else null if both zero, else null for "N/A pct". */
  percentDelta: number | null;
};

export type ScenarioGoldenCompareResult = {
  scenarioId: string;
  status: 'PASS' | 'FAIL';
  errors: string[];
  guardrailFailures: string[];
  diffs: MetricDiffEntry[];
  /** Optional per-scenario artifact path (repo-relative). */
  artifactJson?: string;
};

export type GoldenCompareReport = {
  schemaVersion: typeof GOLDEN_COMPARE_SCHEMA_VERSION;
  generatedAtIso: string;
  overall: 'PASS' | 'FAIL';
  scenarios: ScenarioGoldenCompareResult[];
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function parseScenarioResultFile(data: unknown): BenchmarkScenarioResultFile {
  if (!isRecord(data)) throw new Error('Benchmark file: expected object');
  if (data.schemaVersion !== BENCHMARK_SCHEMA_VERSION) {
    throw new Error(`Benchmark file: unsupported schemaVersion ${String(data.schemaVersion)}`);
  }
  if (typeof data.scenarioId !== 'string') throw new Error('Benchmark file: missing scenarioId');
  const m = data.metrics;
  if (!isRecord(m) || !isRecord(m.naive) || !isRecord(m.smart)) {
    throw new Error('Benchmark file: missing metrics.naive / metrics.smart');
  }
  return data as unknown as BenchmarkScenarioResultFile;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function diffMetricValues(
  golden: number,
  current: number,
): { delta: number; percentDelta: number | null } {
  const delta = round6(current - golden);
  if (!Number.isFinite(golden) || !Number.isFinite(current)) {
    return { delta, percentDelta: null };
  }
  if (golden === 0 && current === 0) return { delta: 0, percentDelta: null };
  if (golden === 0) return { delta, percentDelta: null };
  return { delta, percentDelta: round6((delta / Math.abs(golden)) * 100) };
}

export function diffPolicyMetrics(
  policy: BenchmarkPolicyLabel,
  goldenM: BenchmarkEvaluationMetrics,
  currentM: BenchmarkEvaluationMetrics,
): MetricDiffEntry[] {
  const out: MetricDiffEntry[] = [];
  for (const key of BENCHMARK_METRIC_KEYS) {
    const g = goldenM[key];
    const c = currentM[key];
    if (typeof g !== 'number' || typeof c !== 'number') continue;
    const { delta, percentDelta } = diffMetricValues(g, c);
    out.push({ policy, metric: key, golden: g, current: c, delta, percentDelta });
  }
  return out;
}

function validateFiniteMetrics(m: BenchmarkEvaluationMetrics, policy: BenchmarkPolicyLabel): string[] {
  const errors: string[] = [];
  for (const key of BENCHMARK_METRIC_KEYS) {
    const v = m[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${policy}.${String(key)} is not a finite number (${String(v)})`);
    }
  }
  return errors;
}

function evaluatePolicyGuardrails(
  scenarioId: string,
  policy: BenchmarkPolicyLabel,
  goldenM: BenchmarkEvaluationMetrics,
  currentM: BenchmarkEvaluationMetrics,
  rules: PolicyGuardrails | undefined,
): string[] {
  if (!rules) return [];
  const failures: string[] = [];

  const check = (
    key: keyof PolicyGuardrails,
    metricKey: keyof BenchmarkEvaluationMetrics,
    label: string,
  ) => {
    const tol = rules[key];
    if (tol === undefined) return;
    const g = goldenM[metricKey];
    const c = currentM[metricKey];
    if (typeof g !== 'number' || typeof c !== 'number') return;
    const limit = g + tol;
    if (c > limit + 1e-9) {
      failures.push(
        `${scenarioId} ${policy} ${label}: current ${c} > golden ${g} + tolerance ${tol} (limit ${limit})`,
      );
    }
  };

  check('comfortViolationMinutes', 'comfortViolationMinutes', 'comfortViolationMinutes');
  check('maxUndershootC', 'maxUndershootC', 'maxUndershootC');
  check('cycleCount', 'cycleCount', 'cycleCount');
  check('totalCostEur', 'totalCostEur', 'totalCostEur');
  check('energyConsumedKWh', 'energyConsumedKWh', 'energyConsumedKWh');

  return failures;
}

export function compareScenarioFiles(
  scenarioId: string,
  goldenJson: unknown,
  currentJson: unknown,
  guardrails: GuardrailsConfig,
): ScenarioGoldenCompareResult {
  const errors: string[] = [];
  let goldenFile: BenchmarkScenarioResultFile;
  let currentFile: BenchmarkScenarioResultFile;
  try {
    goldenFile = parseScenarioResultFile(goldenJson);
  } catch (e) {
    errors.push(`golden parse: ${e instanceof Error ? e.message : String(e)}`);
    return {
      scenarioId,
      status: 'FAIL',
      errors,
      guardrailFailures: [],
      diffs: [],
    };
  }
  try {
    currentFile = parseScenarioResultFile(currentJson);
  } catch (e) {
    errors.push(`current parse: ${e instanceof Error ? e.message : String(e)}`);
    return {
      scenarioId,
      status: 'FAIL',
      errors,
      guardrailFailures: [],
      diffs: [],
    };
  }

  if (goldenFile.scenarioId !== scenarioId) {
    errors.push(`golden scenarioId mismatch: file ${scenarioId} vs json ${goldenFile.scenarioId}`);
  }
  if (currentFile.scenarioId !== scenarioId) {
    errors.push(`current scenarioId mismatch: file ${scenarioId} vs json ${currentFile.scenarioId}`);
  }

  errors.push(...validateFiniteMetrics(goldenFile.metrics.naive, 'naive'));
  errors.push(...validateFiniteMetrics(goldenFile.metrics.smart, 'smart'));
  errors.push(...validateFiniteMetrics(currentFile.metrics.naive, 'naive'));
  errors.push(...validateFiniteMetrics(currentFile.metrics.smart, 'smart'));

  const diffs: MetricDiffEntry[] = [
    ...diffPolicyMetrics('naive', goldenFile.metrics.naive, currentFile.metrics.naive),
    ...diffPolicyMetrics('smart', goldenFile.metrics.smart, currentFile.metrics.smart),
  ];

  const guardrailFailures: string[] = [
    ...evaluatePolicyGuardrails(
      scenarioId,
      'naive',
      goldenFile.metrics.naive,
      currentFile.metrics.naive,
      guardrails.naive,
    ),
    ...evaluatePolicyGuardrails(
      scenarioId,
      'smart',
      goldenFile.metrics.smart,
      currentFile.metrics.smart,
      guardrails.smart,
    ),
  ];

  const status: 'PASS' | 'FAIL' =
    errors.length > 0 || guardrailFailures.length > 0 ? 'FAIL' : 'PASS';

  return {
    scenarioId,
    status,
    errors,
    guardrailFailures,
    diffs,
    artifactJson: `artifacts/benchmarks/diff/scenarios/${scenarioId}.json`,
  };
}

export type CompareGoldenDirectoriesOptions = {
  repoRoot: string;
  guardrails: GuardrailsConfig;
  goldenSubdir?: string;
  currentSubdir?: string;
  diffSubdir?: string;
  /** Write per-scenario diff JSON under diff/scenarios/. */
  writePerScenarioDiff?: boolean;
};

export async function compareGoldenDirectories(
  options: CompareGoldenDirectoriesOptions,
): Promise<GoldenCompareReport> {
  const {
    repoRoot,
    guardrails,
    goldenSubdir = join('artifacts', 'benchmarks', 'golden'),
    currentSubdir = join('artifacts', 'benchmarks', 'current'),
    diffSubdir = join('artifacts', 'benchmarks', 'diff'),
    writePerScenarioDiff = true,
  } = options;

  const goldenDir = join(repoRoot, goldenSubdir);
  const currentDir = join(repoRoot, currentSubdir);
  const diffDir = join(repoRoot, diffSubdir);
  const scenariosDiffDir = join(diffDir, 'scenarios');

  if (!existsSync(goldenDir)) {
    return {
      schemaVersion: GOLDEN_COMPARE_SCHEMA_VERSION,
      generatedAtIso: new Date().toISOString(),
      overall: 'FAIL',
      scenarios: [
        {
          scenarioId: '_golden_missing',
          status: 'FAIL',
          errors: [`Golden directory missing: ${goldenDir}`],
          guardrailFailures: [],
          diffs: [],
        },
      ],
    };
  }

  const goldenFiles = (await readdir(goldenDir)).filter(
    (f) => f.endsWith('.json') && f !== 'index.json',
  );

  if (goldenFiles.length === 0) {
    return {
      schemaVersion: GOLDEN_COMPARE_SCHEMA_VERSION,
      generatedAtIso: new Date().toISOString(),
      overall: 'FAIL',
      scenarios: [
        {
          scenarioId: '_empty_golden',
          status: 'FAIL',
          errors: [
            `No scenario JSON files in ${goldenDir} (expected *.json except index.json). Run pnpm benchmark:accept after pnpm benchmark.`,
          ],
          guardrailFailures: [],
          diffs: [],
        },
      ],
    };
  }

  if (writePerScenarioDiff) {
    await mkdir(scenariosDiffDir, { recursive: true });
  }

  const scenarios: ScenarioGoldenCompareResult[] = [];

  for (const file of goldenFiles.sort()) {
    const scenarioId = file.replace(/\.json$/i, '');
    const goldenPath = join(goldenDir, file);
    const currentPath = join(currentDir, file);

    if (!existsSync(currentPath)) {
      const missing: ScenarioGoldenCompareResult = {
        scenarioId,
        status: 'FAIL',
        errors: [`Missing current benchmark file: ${currentPath}`],
        guardrailFailures: [],
        diffs: [],
      };
      scenarios.push(missing);
      if (writePerScenarioDiff) {
        await writeFile(
          join(scenariosDiffDir, `${scenarioId}.json`),
          stableStringify({
            schemaVersion: GOLDEN_COMPARE_SCHEMA_VERSION,
            scenarioId,
            status: missing.status,
            errors: missing.errors,
            guardrailFailures: missing.guardrailFailures,
            diffs: missing.diffs,
          }),
          'utf8',
        );
      }
      continue;
    }

    const goldenRaw = JSON.parse(await readFile(goldenPath, 'utf8')) as unknown;
    const currentRaw = JSON.parse(await readFile(currentPath, 'utf8')) as unknown;
    const result = compareScenarioFiles(scenarioId, goldenRaw, currentRaw, guardrails);
    scenarios.push(result);

    if (writePerScenarioDiff) {
      await writeFile(
        join(scenariosDiffDir, `${scenarioId}.json`),
        stableStringify({
          schemaVersion: GOLDEN_COMPARE_SCHEMA_VERSION,
          scenarioId,
          status: result.status,
          errors: result.errors,
          guardrailFailures: result.guardrailFailures,
          diffs: result.diffs,
        }),
        'utf8',
      );
    }
  }

  const overall: 'PASS' | 'FAIL' = scenarios.every((s) => s.status === 'PASS') ? 'PASS' : 'FAIL';

  return {
    schemaVersion: GOLDEN_COMPARE_SCHEMA_VERSION,
    generatedAtIso: new Date().toISOString(),
    overall,
    scenarios,
  };
}

export function formatCompareReportMarkdown(report: GoldenCompareReport): string {
  const lines: string[] = [
    '# Golden benchmark comparison',
    '',
    `**Overall:** ${report.overall === 'PASS' ? 'PASS' : 'FAIL'}`,
    '',
    `Generated: \`${report.generatedAtIso}\``,
    '',
    '| Scenario | Status | Errors | Guardrails |',
    '|----------|--------|--------|------------|',
  ];

  for (const s of report.scenarios) {
    const ec = s.errors.length;
    const gc = s.guardrailFailures.length;
    lines.push(`| ${s.scenarioId} | **${s.status}** | ${ec} | ${gc} |`);
  }

  lines.push('', '## Details', '');

  for (const s of report.scenarios) {
    lines.push(`### ${s.scenarioId}`, '');
    if (s.errors.length) {
      lines.push('**Errors**', ...s.errors.map((e) => `- ${e}`), '');
    }
    if (s.guardrailFailures.length) {
      lines.push('**Guardrail failures**', ...s.guardrailFailures.map((e) => `- ${e}`), '');
    }
    if (s.diffs.length && (s.errors.length || s.guardrailFailures.length || s.status === 'PASS')) {
      lines.push(
        '| Policy | Metric | Golden | Current | Δ | Δ% |',
        '|--------|--------|--------|---------|---|-----|',
      );
      for (const d of s.diffs) {
        const pct = d.percentDelta === null ? '—' : `${d.percentDelta.toFixed(2)}%`;
        lines.push(
          `| ${d.policy} | ${String(d.metric)} | ${d.golden} | ${d.current} | ${d.delta} | ${pct} |`,
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

export async function writeCompareReportArtifacts(
  repoRoot: string,
  report: GoldenCompareReport,
  diffSubdir = join('artifacts', 'benchmarks', 'diff'),
): Promise<void> {
  const diffDir = join(repoRoot, diffSubdir);
  await mkdir(diffDir, { recursive: true });
  await writeFile(join(diffDir, 'index.json'), stableStringify(report), 'utf8');
  await writeFile(join(diffDir, 'index.md'), formatCompareReportMarkdown(report), 'utf8');
}
