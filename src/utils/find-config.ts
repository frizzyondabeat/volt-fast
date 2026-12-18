import fs from 'fs-extra';
import path from 'path';
import { resolveFramework } from '../frameworks/index.js';

export async function findExistingConfig(
  dir: string,
  candidates: string[]
): Promise<string | null> {
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(dir, candidate))) return candidate;
  }
  return null;
}

/** The framework's preferred Tailwind CSS entry, without touching disk. */
export function getDefaultTailwindCssPath(detectedTools: string[]): string {
  return resolveFramework(detectedTools).tailwind.cssCandidates[0];
}

/** The framework's Tailwind CSS entry that already exists in `projectDir`,
 * falling back to its preferred path when none does. */
export async function resolveTailwindCssPath(
  projectDir: string,
  detectedTools: string[]
): Promise<string> {
  const candidates = resolveFramework(detectedTools).tailwind.cssCandidates;
  return (await findExistingConfig(projectDir, candidates)) ?? candidates[0];
}
