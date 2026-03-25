#!/usr/bin/env node
process.env.TZ = 'UTC';

import { acceptGoldenFromCurrent } from './acceptGolden.js';
import { findMonorepoRoot } from './runner.js';

const root = findMonorepoRoot(process.cwd());

acceptGoldenFromCurrent(root)
  .then((files) => {
    console.log(`[benchmark:accept] copied ${files.length} file(s) → artifacts/benchmarks/golden/`);
    for (const f of files.sort()) console.log(`  - ${f}`);
  })
  .catch((err: unknown) => {
    console.error('[benchmark:accept] failed', err);
    process.exitCode = 1;
  });
