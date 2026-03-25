import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ComparisonEngine } from '../engine/ComparisonEngine.js';
import { buildEvaluationMetrics } from './computeMetrics.js';
import { cloneRooms, createBenchmarkComparisonEngine } from './engineFactory.js';
import { stableStringify } from './stableJson.js';
import type {
  BenchmarkRunIndex,
  BenchmarkScenario,
  BenchmarkScenarioResultFile,
} from './types.js';
import { BENCHMARK_SCHEMA_VERSION } from './types.js';
import { validateScenario } from './validateScenario.js';
import { BENCHMARK_SCENARIOS } from './scenarios/index.js';

/** Walk up from `start` until `pnpm-workspace.yaml` exists (monorepo root). */
export function findMonorepoRoot(startDir: string): string {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not find pnpm-workspace.yaml above ${startDir}`);
    }
    dir = parent;
  }
}

/** Suppresses console noise during batch benchmark runs (CLI / reports). */
export async function withSilentConsole<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
}

export async function runBenchmarkScenario(
  scenario: BenchmarkScenario,
  engine: ComparisonEngine,
): Promise<BenchmarkScenarioResultFile> {
  validateScenario(scenario);
  const rooms = cloneRooms(scenario.rooms);
  const report = await withSilentConsole(() =>
    engine.runComparison(
      rooms,
      scenario.weatherForecast,
      scenario.startTime,
      scenario.horizonHours,
      scenario.priceForecast,
      scenario.dtMinutes,
    ),
  );

  const naive = buildEvaluationMetrics(scenario, report, 'naive', report.naive);
  const smart = buildEvaluationMetrics(scenario, report, 'smart', report.smart);

  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId: scenario.id,
    description: scenario.description,
    horizonHours: scenario.horizonHours,
    dtMinutes: scenario.dtMinutes,
    startTimeIso: scenario.startTime.toISOString(),
    tags: scenario.tags,
    metrics: { naive, smart },
  };
}

export type RunAllBenchmarksOptions = {
  /** Output directory (defaults to `<repo>/artifacts/benchmarks/current`). */
  outDir?: string;
  /** If set, only these scenario ids run. */
  only?: ReadonlySet<string>;
  /** Starting directory for monorepo root discovery (default `process.cwd()`). */
  cwd?: string;
};

export async function runAllBenchmarks(options: RunAllBenchmarksOptions = {}): Promise<BenchmarkRunIndex> {
  const scenarios = BENCHMARK_SCENARIOS.filter((s) => (options.only ? options.only.has(s.id) : true));

  const root = findMonorepoRoot(options.cwd ?? process.cwd());
  const outDir = options.outDir ?? join(root, 'artifacts', 'benchmarks', 'current');
  await mkdir(outDir, { recursive: true });

  const indexScenarios: BenchmarkRunIndex['scenarios'] = [];

  for (const scenario of scenarios) {
    const engine = createBenchmarkComparisonEngine(scenario.configOverrides, scenario.dhw);
    const result = await runBenchmarkScenario(scenario, engine);
    const fileName = `${scenario.id}.json`;
    const artifactPath = join(outDir, fileName);
    await writeFile(artifactPath, stableStringify(result), 'utf8');

    indexScenarios.push({
      id: scenario.id,
      description: scenario.description,
      artifact: `artifacts/benchmarks/current/${fileName}`,
      naive: {
        totalCostEur: result.metrics.naive.totalCostEur,
        energyConsumedKWh: result.metrics.naive.energyConsumedKWh,
        avgPaidPriceEurKWh: result.metrics.naive.avgPaidPriceEurKWh,
        comfortViolationMinutes: result.metrics.naive.comfortViolationMinutes,
      },
      smart: {
        totalCostEur: result.metrics.smart.totalCostEur,
        energyConsumedKWh: result.metrics.smart.energyConsumedKWh,
        avgPaidPriceEurKWh: result.metrics.smart.avgPaidPriceEurKWh,
        comfortViolationMinutes: result.metrics.smart.comfortViolationMinutes,
      },
    });
  }

  const index: BenchmarkRunIndex = {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    generatedAtIso: new Date().toISOString(),
    scenarios: indexScenarios,
  };

  await writeFile(join(outDir, 'index.json'), stableStringify(index), 'utf8');

  const mdLines = [
    '# Benchmark run summary',
    '',
    `Generated: \`${index.generatedAtIso}\``,
    '',
    '| Scenario | naive kWh | smart kWh | naive € | smart € |',
    '|----------|------------|------------|---------|---------|',
    ...indexScenarios.map(
      (r) =>
        `| ${r.id} | ${r.naive.energyConsumedKWh.toFixed(2)} | ${r.smart.energyConsumedKWh.toFixed(2)} | ${r.naive.totalCostEur.toFixed(2)} | ${r.smart.totalCostEur.toFixed(2)} |`,
    ),
    '',
  ];
  await writeFile(join(outDir, 'INDEX.md'), mdLines.join('\n'), 'utf8');

  return index;
}
