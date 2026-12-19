import { execa } from 'execa';
import fs from 'fs-extra';
import path from 'path';
import {
  rewriteComponentUrls,
  rewriteRelativeSpecifiers,
  type ImportAlias,
} from './embedded-imports.js';
import type { FileRename } from './rename-plan.js';

export type AppliedRename = {
  from: string;
  to: string;
  referencesUpdated: string[];
};
export type RenameResult = {
  applied: AppliedRename[];
  manualCheckNeeded: string[];
  usedTsconfig: boolean;
};

function toRelative(projectDir: string, absPath: string): string {
  return path.relative(projectDir, absPath).split(path.sep).join('/');
}

function isCaseOnlyRename(fromAbs: string, toAbs: string): boolean {
  return fromAbs !== toAbs && fromAbs.toLowerCase() === toAbs.toLowerCase();
}

/** Files whose imports are rewritten: scripts, component files and
 * stylesheets (for `@import`). */
const REFERENCING_FILE = /\.(tsx?|jsx?|mts|cts|mjs|cjs|astro|vue|svelte|css|scss)$/i;

/** Project-root files that name source files by path: an HTML entry
 * (`<script src="/src/main.tsx">`), `package.json` (`main`, `exports`), and
 * TypeScript or Angular project files (`include`, `files`, `main`). */
const ROOT_PATH_FILE = /^(?:[^/]+\.html|package\.json|tsconfig(?:\.[\w-]+)?\.json|jsconfig\.json|angular\.json)$/i;

/** A quoted path in a root file: `/src/x.ts`, `./src/x.ts` or `src/x.ts`. */
const ROOT_PATH = /(["'])(\.?\/)?([\w@.-][^"'\s<>?#]*\.\w+)([?#][^"'\s<>]*)?\1/g;

/** Pure: rewrites quoted paths in a root file (see ROOT_PATH_FILE) that name
 * a renamed file exactly, keeping their `/` or `./` prefix. */
export function rewriteRootPaths(
  text: string,
  projectDir: string,
  renames: ReadonlyMap<string, string>
): { text: string; matched: string[] } {
  const matched = new Set<string>();
  const next = text.replace(ROOT_PATH, (match, quote: string, prefix: string | undefined, rel: string, suffix: string | undefined) => {
    const from = path.resolve(projectDir, rel);
    const to = renames.get(from);
    if (!to) return match;
    matched.add(from);
    return `${quote}${prefix ?? ''}${toRelative(projectDir, to)}${suffix ?? ''}${quote}`;
  });
  return { text: next, matched: [...matched] };
}

/** Renames files and rewrites every reference to them: relative and alias
 * imports, exports, dynamic imports, `require()`, test mocks, CSS
 * `@import`s, Angular `templateUrl`/`styleUrl(s)`, explicit relative paths
 * (`new URL('./x.svg', import.meta.url)`), and paths in root files such as
 * `index.html` and `package.json`. Each reference keeps its style: no
 * extension, `.js` for a `.ts` file (NodeNext), a `?raw` query.
 * Renames change only a basename, so every file keeps its directory and its
 * relative specifiers resolve from where they are. Nothing touches disk
 * when `dryRun` is true. */
export async function applyRenamePlan(
  projectDir: string,
  allSourceFiles: string[],
  renames: FileRename[],
  { dryRun, aliases = [] }: { dryRun: boolean; aliases?: readonly ImportAlias[] }
): Promise<RenameResult> {
  const usedTsconfig = await fs.pathExists(path.join(projectDir, 'tsconfig.json'));
  const renameMap = new Map(
    renames.map((r) => [path.resolve(projectDir, r.from), path.resolve(projectDir, r.to)])
  );
  const applied: AppliedRename[] = renames.map((r) => ({ from: r.from, to: r.to, referencesUpdated: [] }));
  const appliedByFrom = new Map(applied.map((a) => [path.resolve(projectDir, a.from), a]));
  const recordReference = (fromAbs: string, rel: string): void => {
    const entry = appliedByFrom.get(fromAbs);
    if (entry && entry.from !== rel && !entry.referencesUpdated.includes(rel)) entry.referencesUpdated.push(rel);
  };

  const rootFiles = (await fs.readdir(projectDir)).filter((name) => ROOT_PATH_FILE.test(name));
  const candidates = [...new Set([...allSourceFiles.filter((f) => REFERENCING_FILE.test(f)), ...rootFiles])];

  const writes: { abs: string; text: string }[] = [];
  const texts: { rel: string; text: string }[] = [];
  for (const rel of candidates) {
    const abs = path.resolve(projectDir, rel);
    let original: string;
    try {
      original = await fs.readFile(abs, 'utf-8');
    } catch {
      continue;
    }
    let text = original;
    const matched: string[] = [];
    if (ROOT_PATH_FILE.test(rel)) {
      const result = rewriteRootPaths(text, projectDir, renameMap);
      text = result.text;
      matched.push(...result.matched);
    }
    if (REFERENCING_FILE.test(rel)) {
      const fileDir = path.dirname(abs);
      for (const rewrite of [
        (t: string) => rewriteRelativeSpecifiers(t, fileDir, renameMap, { aliases }),
        (t: string) => rewriteComponentUrls(t, fileDir, renameMap),
      ]) {
        const result = rewrite(text);
        text = result.text;
        matched.push(...result.matched);
      }
    }
    texts.push({ rel, text });
    if (text === original) continue;
    writes.push({ abs, text });
    for (const fromAbs of matched) recordReference(fromAbs, rel);
  }

  // Best-effort check for references none of the above caught (a template
  // string, a path built at runtime): surfaced, not hidden.
  const manualCheckNeeded: string[] = [];
  for (const rename of renames) {
    const oldBase = path.basename(rename.from).replace(/\.[^.]+$/, '');
    const escaped = oldBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // With or without the extension: `@/components/MyCard` or `$lib/MyCard.svelte`.
    const pattern = new RegExp(`['"\`][^'"\`]*/${escaped}(\\.[\\w]+)?['"\`]`);
    for (const { rel, text } of texts) {
      if (pattern.test(text)) {
        manualCheckNeeded.push(`${rel} still references "${oldBase}" — check for a path-alias import that wasn't rewritten`);
      }
    }
  }

  if (!dryRun) {
    // Before the moves, so a renamed file keeps its own rewrites.
    for (const { abs, text } of writes) await fs.writeFile(abs, text, 'utf-8');
    for (const rename of renames) {
      const fromAbs = path.resolve(projectDir, rename.from);
      const toAbs = path.resolve(projectDir, rename.to);
      if (isCaseOnlyRename(fromAbs, toAbs)) {
        // A direct rename between paths differing only in case is a no-op on
        // case-insensitive filesystems: go through a temporary name.
        const tempAbs = path.join(
          path.dirname(toAbs),
          `__volt_fast_tmp_${Date.now()}_${Math.random().toString(36).slice(2)}${path.extname(toAbs)}`
        );
        await fs.move(fromAbs, tempAbs);
        await fs.move(tempAbs, toAbs);
      } else {
        await fs.move(fromAbs, toAbs);
      }
    }
    const unrecorded = await recordCaseOnlyRenamesInGit(
      projectDir,
      renames.filter((r) => isCaseOnlyRename(path.resolve(projectDir, r.from), path.resolve(projectDir, r.to)))
    );
    for (const rename of unrecorded) {
      manualCheckNeeded.push(
        `git still tracks ${rename.from}: record the rename with "git rm --cached -- ${rename.from} && git add -- ${rename.to}"`
      );
    }
  }

  return { applied, manualCheckNeeded, usedTsconfig };
}

/**
 * Git on a case-insensitive filesystem (macOS, Windows: core.ignorecase)
 * does not notice `Card.tsx` becoming `card.tsx`: it keeps tracking the old
 * name, so the rename never reaches the repo and imports of `./card` break
 * on Linux CI. Record each such rename in the index as `git mv` does: move
 * the index entry, keeping its staged blob and mode, so staged and unstaged
 * edits stay as they were. Paths are literal (`src/[id]/Card.tsx` is not a
 * glob), and the old entry is removed only once the new one is in place.
 * Returns the renames it could not record; outside a git repo, or for
 * untracked files, there is nothing to record.
 */
export async function recordCaseOnlyRenamesInGit(
  projectDir: string,
  renames: readonly FileRename[]
): Promise<FileRename[]> {
  if (renames.length === 0) return [];
  const git = (args: string[]) => execa('git', ['--literal-pathspecs', ...args], { cwd: projectDir, reject: false });
  // Index paths are relative to the repo root, which may be above
  // projectDir; git gives projectDir's place in it (`apps/web/`), which
  // stays right when a symlink (macOS /var -> /private/var) is involved.
  const where = await git(['rev-parse', '--show-toplevel', '--show-prefix']);
  if (where.exitCode !== 0) return [];
  const [repoRoot, prefix = ''] = where.stdout.split('\n');
  const failed: FileRename[] = [];
  for (const rename of renames) {
    const fromPath = `${prefix}${rename.from}`;
    const toPath = `${prefix}${rename.to}`;
    const entry = await execa('git', ['--literal-pathspecs', 'ls-files', '--stage', '--', fromPath], { cwd: repoRoot, reject: false });
    // "<mode> <blob> <stage>\t<path>" — exactly this path, or untracked.
    const line = entry.stdout.split('\n').find((l) => l.split('\t')[1] === fromPath);
    if (!line) continue;
    const [mode, blob] = line.split(/\s+/);
    const added = await execa('git', ['update-index', '--add', '--cacheinfo', `${mode},${blob},${toPath}`], { cwd: repoRoot, reject: false });
    const removed = added.exitCode === 0
      ? await execa('git', ['update-index', '--force-remove', '--', fromPath], { cwd: repoRoot, reject: false })
      : added;
    if (removed.exitCode !== 0) failed.push(rename);
  }
  return failed;
}

/** Whether the git work tree containing `dir` has uncommitted changes, or
 * null when `dir` is not inside a git repo. */
export async function hasUncommittedChanges(dir: string): Promise<boolean | null> {
  // Untracked files count whatever status.showUntrackedFiles says.
  const result = await execa('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: dir, reject: false });
  if (result.exitCode !== 0) return null;
  return result.stdout.trim().length > 0;
}
