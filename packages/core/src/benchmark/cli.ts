#!/usr/bin/env node
/**
 * CLI: run from monorepo root via `pnpm benchmark` (see package scripts).
 * Forces UTC for stable local-time components in controllers / occupancy.
 */
process.env.TZ = 'UTC';

import { runAllBenchmarks } from './runner.js';

const onlyArg = process.argv.find((a: string) => a.startsWith('--only='));
const only: ReadonlySet<string> | undefined = onlyArg
  ? new Set<string>(
      onlyArg
        .slice('--only='.length)
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean),
    )
  : undefined;

runAllBenchmarks({ only })
  .then((idx) => {
    console.log(`[benchmark] wrote ${idx.scenarios.length} scenario(s) + index.json + INDEX.md`);
    for (const s of idx.scenarios) {
      console.log(`  - ${s.artifact}`);
    }
  })
  .catch((err: unknown) => {
    console.error('[benchmark] failed', err);
    process.exitCode = 1;
  });
