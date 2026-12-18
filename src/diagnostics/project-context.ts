import fs from 'fs-extra';
import path from 'path';

export type PackageJson = {
  name?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  [key: string]: unknown;
};

/** Everything a diagnostic check needs about the project, loaded once. */
export type ProjectContext = {
  dir: string;
  pkg: PackageJson | null;
  /** Why package.json could not be used, when `pkg` is null. */
  pkgProblem: 'missing' | 'invalid' | null;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  /** dependencies + devDependencies (+ peer), devDependencies winning. */
  allDeps: Record<string, string>;
  scripts: Record<string, string>;
  /** Root-level entry names (files and directories). */
  rootEntries: Set<string>;
};

function asRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => typeof v === 'string'
    )
  ) as Record<string, string>;
}

export async function loadProjectContext(dir: string): Promise<ProjectContext> {
  const resolved = path.resolve(dir);
  const rootEntries = new Set(await fs.readdir(resolved));

  let pkg: PackageJson | null = null;
  let pkgProblem: ProjectContext['pkgProblem'] = null;
  if (!rootEntries.has('package.json')) {
    pkgProblem = 'missing';
  } else {
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(resolved, 'package.json'), 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        pkg = parsed as PackageJson;
      } else {
        pkgProblem = 'invalid';
      }
    } catch {
      pkgProblem = 'invalid';
    }
  }

  const dependencies = asRecord(pkg?.dependencies);
  const devDependencies = asRecord(pkg?.devDependencies);
  return {
    dir: resolved,
    pkg,
    pkgProblem,
    dependencies,
    devDependencies,
    allDeps: { ...asRecord(pkg?.peerDependencies), ...dependencies, ...devDependencies },
    scripts: asRecord(pkg?.scripts),
    rootEntries,
  };
}

/** Root-level files from `candidates` that exist, in candidate order. */
export function presentFiles(ctx: ProjectContext, candidates: string[]): string[] {
  return candidates.filter((candidate) => ctx.rootEntries.has(candidate));
}

/** Major version from a semver range such as `^9.1.0` or `~4`; null when
 * the range is not a plain version (`latest`, `workspace:*`, git URLs...). */
export function majorVersion(range: string | undefined): number | null {
  // An npm alias (`npm:typescript@~7.0.2`) carries the range after the name.
  const spec = range?.replace(/^\s*npm:(@[^/]+\/)?[^@]+@/, '');
  const match = spec?.match(/^\s*[\^~>=v]*\s*(\d+)/);
  return match ? Number(match[1]) : null;
}
