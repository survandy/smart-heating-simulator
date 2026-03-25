process.env.TZ = 'UTC';

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compareGoldenDirectories,
  compareScenarioFiles,
  parseScenarioResultFile,
  writeCompareReportArtifacts,
} from '../compareGolden.js';
import { GUARDRAILS_CONFIG } from '../guardrails.config.js';
import type { BenchmarkScenarioResultFile } from '../types.js';
import { BENCHMARK_SCHEMA_VERSION } from '../types.js';

function sampleResult(scenarioId: string, smartUndershoot = 1.044896): BenchmarkScenarioResultFile {
  const naive = {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId,
    policyLabel: 'naive' as const,
    totalCostEur: 1,
    energyConsumedKWh: 10,
    energyProducedKWh: 36,
    runtimeMinutes: 450,
    cycleCount: 3,
    avgCOP: 3.6,
    avgFlowTempC: 40,
    comfortViolationMinutes: 0,
    degreeHoursBelowTarget: 7.5,
    maxUndershootC: 1,
    maxOvershootC: 2,
    expensiveHourConsumptionKWh: 0,
    cheapHourConsumptionKWh: 0,
    avgPaidPriceEurKWh: 0.1,
  };
  const smart = {
    ...naive,
    policyLabel: 'smart' as const,
    totalCostEur: 0.9,
    energyConsumedKWh: 9,
    avgCOP: 4,
    avgFlowTempC: 28,
    maxUndershootC: smartUndershoot,
  };
  return {
    schemaVersion: BENCHMARK_SCHEMA_VERSION,
    scenarioId,
    description: 'test',
    horizonHours: 24,
    dtMinutes: 15,
    startTimeIso: '2026-01-01T00:00:00.000Z',
    metrics: { naive, smart },
  };
}

describe('parseScenarioResultFile', () => {
  it('accepts valid benchmark JSON', () => {
    const r = sampleResult('t1');
    expect(() => parseScenarioResultFile(r as unknown)).not.toThrow();
  });

  it('rejects invalid payload', () => {
    expect(() => parseScenarioResultFile(null)).toThrow();
  });
});

describe('compareScenarioFiles', () => {
  it('PASS when golden and current are identical', () => {
    const g = sampleResult('flat');
    const c = sampleResult('flat');
    const res = compareScenarioFiles('flat', g, c, GUARDRAILS_CONFIG);
    expect(res.status).toBe('PASS');
    expect(res.errors).toHaveLength(0);
    expect(res.guardrailFailures).toHaveLength(0);
  });

  it('FAIL guardrail when smart maxUndershootC worsens beyond tolerance', () => {
    const golden = sampleResult('x', 1.0);
    const current = sampleResult('x', 3.0);
    const res = compareScenarioFiles('x', golden, current, GUARDRAILS_CONFIG);
    expect(res.status).toBe('FAIL');
    expect(res.guardrailFailures.some((m) => m.includes('maxUndershootC'))).toBe(true);
  });

  it('FAIL when metrics are NaN', () => {
    const golden = sampleResult('x');
    const current = sampleResult('x');
    current.metrics.smart = {
      ...current.metrics.smart,
      avgCOP: Number.NaN,
    };
    const res = compareScenarioFiles('x', golden, current, GUARDRAILS_CONFIG);
    expect(res.status).toBe('FAIL');
    expect(res.errors.some((e) => e.includes('avgCOP'))).toBe(true);
  });
});

describe('compareGoldenDirectories', () => {
  let repoTmp: string | undefined;

  afterEach(async () => {
    if (repoTmp !== undefined) {
      await rm(repoTmp, { recursive: true, force: true });
      repoTmp = undefined;
    }
  });

  it('FAIL when current file missing for golden scenario', async () => {
    repoTmp = await mkdtemp(join(tmpdir(), 'hc-gc-'));
    const goldenDir = join(repoTmp, 'g', 'golden');
    const currentDir = join(repoTmp, 'g', 'current');
    const diffDir = join(repoTmp, 'g', 'diff');
    await mkdir(goldenDir, { recursive: true });
    await mkdir(currentDir, { recursive: true });
    await writeFile(
      join(goldenDir, 'only_golden.json'),
      JSON.stringify(sampleResult('only_golden')),
      'utf8',
    );

    const report = await compareGoldenDirectories({
      repoRoot: join(repoTmp, 'g'),
      goldenSubdir: join('golden'),
      currentSubdir: join('current'),
      diffSubdir: join('diff'),
      guardrails: GUARDRAILS_CONFIG,
      writePerScenarioDiff: false,
    });

    expect(report.overall).toBe('FAIL');
    const s = report.scenarios.find((x) => x.scenarioId === 'only_golden');
    expect(s?.errors.some((e) => e.includes('Missing current'))).toBe(true);
    await writeCompareReportArtifacts(join(repoTmp, 'g'), report, join('diff'));
    expect(existsSync(join(diffDir, 'index.json'))).toBe(true);
  });

  it('writes diff artifacts and PASS for identical tree', async () => {
    repoTmp = await mkdtemp(join(tmpdir(), 'hc-gc2-'));
    const base = join(repoTmp, 'h');
    const goldenDir = join(base, 'golden');
    const currentDir = join(base, 'current');
    const diffDir = join(base, 'diff');
    await mkdir(goldenDir, { recursive: true });
    await mkdir(currentDir, { recursive: true });
    const payload = JSON.stringify(sampleResult('match'));
    await writeFile(join(goldenDir, 'match.json'), payload, 'utf8');
    await writeFile(join(currentDir, 'match.json'), payload, 'utf8');

    const report = await compareGoldenDirectories({
      repoRoot: base,
      goldenSubdir: 'golden',
      currentSubdir: 'current',
      diffSubdir: 'diff',
      guardrails: GUARDRAILS_CONFIG,
      writePerScenarioDiff: true,
    });

    expect(report.overall).toBe('PASS');
    await writeCompareReportArtifacts(base, report, 'diff');
    const idx = JSON.parse(await readFile(join(diffDir, 'index.json'), 'utf8')) as {
      overall: string;
    };
    expect(idx.overall).toBe('PASS');
    expect(existsSync(join(diffDir, 'scenarios', 'match.json'))).toBe(true);
  });

  it('FAIL when golden dir has no scenario JSON files', async () => {
    repoTmp = await mkdtemp(join(tmpdir(), 'hc-gc3-'));
    const base = join(repoTmp, 'e');
    await mkdir(join(base, 'golden'), { recursive: true });
    await mkdir(join(base, 'current'), { recursive: true });
    const report = await compareGoldenDirectories({
      repoRoot: base,
      goldenSubdir: 'golden',
      currentSubdir: 'current',
      diffSubdir: 'diff',
      guardrails: GUARDRAILS_CONFIG,
      writePerScenarioDiff: false,
    });
    expect(report.overall).toBe('FAIL');
    expect(report.scenarios[0]?.scenarioId).toBe('_empty_golden');
  });
});
