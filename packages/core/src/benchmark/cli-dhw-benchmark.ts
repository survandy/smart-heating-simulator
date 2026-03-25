#!/usr/bin/env node
/**
 * DHW benchmark summary: for each DHW scenario, runs heating-only baseline + full DHW comparison.
 * Writes `artifacts/benchmarks/dhw-diff/index.{json,md}`.
 */
process.env.TZ = 'UTC';

import { BENCHMARK_SCENARIOS } from './scenarios/index.js';
import {
  buildDhwBenchmarkReport,
  formatDhwBenchmarkMarkdown,
  writeDhwBenchmarkArtifacts,
} from './dhwBenchmarkReport.js';
import { scenarioWithoutDhw, isDhwBenchmarkScenario } from './dhwScenarioUtils.js';
import { createBenchmarkComparisonEngine } from './engineFactory.js';
import { findMonorepoRoot, runBenchmarkScenario, withSilentConsole } from './runner.js';

async function main(): Promise<void> {
  const dhwScenarios = BENCHMARK_SCENARIOS.filter(isDhwBenchmarkScenario);
  if (dhwScenarios.length === 0) {
    console.error('[benchmark:dhw] no scenarios with dhw attachment');
    process.exitCode = 1;
    return;
  }

  const triples: Array<{
    scenario: (typeof dhwScenarios)[number];
    heatingOnly: Awaited<ReturnType<typeof runBenchmarkScenario>>;
    withDhw: Awaited<ReturnType<typeof runBenchmarkScenario>>;
  }> = [];

  for (const scenario of dhwScenarios) {
    const heatingScenario = scenarioWithoutDhw(scenario);
    const heatingOnly = await withSilentConsole(() =>
      runBenchmarkScenario(
        heatingScenario,
        createBenchmarkComparisonEngine(heatingScenario.configOverrides),
      ),
    );
    const withDhw = await withSilentConsole(() =>
      runBenchmarkScenario(
        scenario,
        createBenchmarkComparisonEngine(scenario.configOverrides, scenario.dhw),
      ),
    );
    triples.push({ scenario, heatingOnly, withDhw });
  }

  const report = buildDhwBenchmarkReport(triples);
  const root = findMonorepoRoot(process.cwd());
  const { jsonPath, mdPath } = await writeDhwBenchmarkArtifacts(report, root);

  console.log(formatDhwBenchmarkMarkdown(report));
  console.log('');
  console.log(`[benchmark:dhw] wrote ${jsonPath}`);
  console.log(`[benchmark:dhw] wrote ${mdPath}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
