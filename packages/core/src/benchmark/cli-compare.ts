#!/usr/bin/env node
process.env.TZ = 'UTC';

import {
  compareGoldenDirectories,
  formatCompareReportMarkdown,
  writeCompareReportArtifacts,
} from './compareGolden.js';
import { GUARDRAILS_CONFIG } from './guardrails.config.js';
import { findMonorepoRoot } from './runner.js';

const root = findMonorepoRoot(process.cwd());

compareGoldenDirectories({ repoRoot: root, guardrails: GUARDRAILS_CONFIG })
  .then(async (report) => {
    await writeCompareReportArtifacts(root, report);
    console.log(formatCompareReportMarkdown(report));
    console.log('');
    console.log(
      `[compare:golden] wrote artifacts/benchmarks/diff/index.json and index.md — overall ${report.overall}`,
    );
    process.exitCode = report.overall === 'PASS' ? 0 : 1;
  })
  .catch((err: unknown) => {
    console.error('[compare:golden] failed', err);
    process.exitCode = 1;
  });
