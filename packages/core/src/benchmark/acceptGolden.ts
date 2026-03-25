import { cp, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Copies all `*.json` from `artifacts/benchmarks/current` into `artifacts/benchmarks/golden`
 * (including `index.json` if present).
 */
export async function acceptGoldenFromCurrent(repoRoot: string): Promise<string[]> {
  const currentDir = join(repoRoot, 'artifacts', 'benchmarks', 'current');
  const goldenDir = join(repoRoot, 'artifacts', 'benchmarks', 'golden');
  await mkdir(goldenDir, { recursive: true });
  const files = await readdir(currentDir);
  const copied: string[] = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    await cp(join(currentDir, f), join(goldenDir, f), { force: true });
    copied.push(f);
  }
  return copied;
}
