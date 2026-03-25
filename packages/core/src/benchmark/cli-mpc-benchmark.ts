#!/usr/bin/env node
/**
 * Compare benchmark scenarios: heuristic smart vs MPC smart (same naive track).
 * Writes `artifacts/benchmarks/mpc-diff/index.{json,md}` and prints a short summary.
 * Does not write golden or modify `artifacts/benchmarks/current`.
 */
process.env.TZ = 'UTC';

import { BENCHMARK_SCENARIOS } from './scenarios/index.js';
import {
  createBenchmarkComparisonEngine,
  createBenchmarkMpcComparisonEngine,
} from './engineFactory.js';
import { buildMpcDiffReport, formatMpcDiffMarkdown, writeMpcDiffArtifacts } from './mpcDiffReport.js';
import { runBenchmarkScenario, findMonorepoRoot } from './runner.js';

async function main(): Promise<void> {
  const pairs: Array<{
    heuristic: Awaited<ReturnType<typeof runBenchmarkScenario>>;
    mpc: Awaited<ReturnType<typeof runBenchmarkScenario>>;
  }> = [];

  for (const scenario of BENCHMARK_SCENARIOS) {
    const heurEngine = createBenchmarkComparisonEngine(scenario.configOverrides, scenario.dhw);
    const mpcEngine = createBenchmarkMpcComparisonEngine(scenario.configOverrides, scenario.dhw);
    const heuristic = await runBenchmarkScenario(scenario, heurEngine);
    const mpc = await runBenchmarkScenario(scenario, mpcEngine);
    pairs.push({ heuristic, mpc });
  }

  const report = buildMpcDiffReport(BENCHMARK_SCENARIOS, pairs);
  const root = findMonorepoRoot(process.cwd());
  const { jsonPath, mdPath } = await writeMpcDiffArtifacts(report, root);

  const md = formatMpcDiffMarkdown(report);
  console.log(md);
  console.log('');
  console.log(`[benchmark:mpc] wrote ${jsonPath}`);
  console.log(`[benchmark:mpc] wrote ${mdPath}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
