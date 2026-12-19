import path from 'path';
import { generic } from '../frameworks/index.js';
import type { FilenameConvention } from '../generators/types.js';
import { convertBasename } from './naming.js';

export type FileRename = { from: string; to: string };
export type RenamePlanConflict = { targetPath: string; sources: string[] };
export type RenamePlan = {
  renames: FileRename[];
  unchanged: string[];
  conflicts: RenamePlanConflict[];
};

/** Extensions an import may leave out, so `./x` can mean any of them. */
const IMPORTABLE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

/** Returns the FilenameConvention that should actually apply to this file's
 * basename, or null if the file must never be renamed. Framework special
 * files (Next.js `page.tsx`, SvelteKit `+page.svelte`, ...) are exact
 * framework requirements, not a style choice, so they're always left
 * untouched. CSS/SCSS basenames always use kebab-case, independent of the
 * requested convention, matching ecosystem norms. */
function resolveConventionForPath(
  posixPath: string,
  convention: FilenameConvention,
  isProtected: (posixPath: string) => boolean
): FilenameConvention | null {
  if (isProtected(posixPath)) return null;

  const ext = path.posix.extname(posixPath).slice(1).toLowerCase();
  if (ext === 'css' || ext === 'scss') return 'KEBAB_CASE';

  return convention;
}

/** Pure: given a flat list of relative file paths, computes which need
 * renaming to conform to `convention`, and flags any collisions where two+
 * source paths (renamed or already-conformant) would resolve to the same
 * target path. `isProtected` marks files the framework requires by name
 * (default: every known framework's, for an unknown project). Collisions are excluded from `renames` entirely — never
 * partially apply one side of a collision. */
export function computeRenamePlan(
  relativePaths: string[],
  convention: FilenameConvention,
  isProtected: (posixPath: string) => boolean = generic.isProtectedFile
): RenamePlan {
  const targets = relativePaths.map((relPath) => {
    const posixPath = toPosix(relPath);
    const dir = path.posix.dirname(posixPath);
    const base = path.posix.basename(posixPath);
    const resolvedConvention = resolveConventionForPath(posixPath, convention, isProtected);
    const newBase =
      resolvedConvention === null ? base : convertBasename(base, resolvedConvention);
    const target = dir === '.' ? newBase : `${dir}/${newBase}`;
    return { source: posixPath, target, changed: newBase !== base };
  });

  const groups = new Map<string, string[]>();
  for (const { source, target } of targets) {
    const key = target.toLowerCase();
    const group = groups.get(key);
    if (group) group.push(source);
    else groups.set(key, [source]);
  }

  const conflictSources = new Set<string>();
  const conflicts: RenamePlanConflict[] = [];
  for (const [, sources] of groups) {
    if (sources.length > 1) {
      const target = targets.find((t) => t.source === sources[0])!.target;
      conflicts.push({ targetPath: target, sources });
      for (const source of sources) conflictSources.add(source);
    }
  }

  // Different files, same import: `MyButton.tsx` -> `my-button.tsx` next to
  // an existing `my-button.ts` leaves `./my-button` resolving to only one of
  // them. Flagged when a rename creates the clash, not for pairs the project
  // already had.
  // Checked against where every file ends up: a file held back by a
  // conflict stays at its own path, which can clash with another rename, so
  // repeat until nothing new is held back.
  const importConflicts = new Set<string>();
  for (let changedThisRound = true; changedThisRound; ) {
    changedThisRound = false;
    const importGroups = new Map<string, { entry: (typeof targets)[number]; finalPath: string }[]>();
    for (const entry of targets) {
      const finalPath = conflictSources.has(entry.source) ? entry.source : entry.target;
      if (!IMPORTABLE_EXT.test(finalPath)) continue;
      const key = finalPath.replace(IMPORTABLE_EXT, '').toLowerCase();
      const group = importGroups.get(key);
      if (group) group.push({ entry, finalPath });
      else importGroups.set(key, [{ entry, finalPath }]);
    }
    for (const [key, group] of importGroups) {
      const renamed = group.filter(({ entry }) => entry.changed && !conflictSources.has(entry.source));
      if (group.length < 2 || renamed.length === 0 || importConflicts.has(key)) continue;
      importConflicts.add(key);
      conflicts.push({ targetPath: group[0].finalPath.replace(IMPORTABLE_EXT, ''), sources: group.map(({ entry }) => entry.source) });
      for (const { entry } of group) conflictSources.add(entry.source);
      changedThisRound = true;
    }
  }

  const renames: FileRename[] = [];
  const unchanged: string[] = [];
  for (const { source, target, changed } of targets) {
    if (conflictSources.has(source)) continue;
    if (!changed) {
      unchanged.push(source);
    } else {
      renames.push({ from: source, to: target });
    }
  }

  return { renames, unchanged, conflicts };
}
