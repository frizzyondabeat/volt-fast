import { execa } from 'execa';
import fs from 'fs-extra';
import path from 'path';
import { Node, Project, SyntaxKind, ts } from 'ts-morph';
import {
  COMPONENT_FILE,
  rewriteComponentUrls,
  rewriteRelativeSpecifiers,
  type ImportAlias,
} from './embedded-imports.js';
import type { FileRename } from './rename-plan.js';

const REWRITABLE_EXT = /\.(tsx?|jsx?)$/i;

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

function toRelativeSpecifier(fromDir: string, targetAbs: string): string {
  const rel = path.relative(fromDir, targetAbs).split(path.sep).join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

const OMITTABLE_EXT = /\.(tsx?|jsx?)$/i;

function stripExt(absPath: string): string {
  return absPath.replace(OMITTABLE_EXT, '');
}

function specifierHasExtension(specifier: string): boolean {
  const lastSegment = specifier.split('/').pop() ?? '';
  return lastSegment.includes('.');
}

/** Rewrites any import/export/dynamic-import/require specifier across the
 * project that resolves to `fromAbs` so it points at `toAbs` instead.
 * ts-morph's `SourceFile.move()` does this automatically for genuine renames,
 * but silently keeps the old-cased specifier for a *case-only* rename
 * (`App.tsx` -> `app.tsx`) — its module-specifier recomputation treats the
 * two paths as "the same file" case-insensitively and leaves it alone. This
 * does the retargeting manually instead, and is reused for `.css`/`.scss`
 * renames too, since those files aren't part of the ts-morph project at all
 * and so get no reference tracking from `move()` in the first place. */
function retargetReferences(
  project: Project,
  projectDir: string,
  fromAbs: string,
  toAbs: string
): string[] {
  const touched = new Set<string>();

  // A relative specifier resolves to fromAbs either exactly (it spelled out
  // the real extension, e.g. `./App.css`, `./App.tsx`) or — only when
  // fromAbs's own extension is TS/JS's omittable kind — via the extensionless
  // form (`./App`). Extensionless specifiers must NOT match a same-named
  // sibling of a different type (e.g. `./App` vs a stray `App.css`), so the
  // loose comparison is gated on fromAbs's extension, not the specifier's.
  const resolves = (fileDir: string, specifier: string): boolean => {
    if (!specifier.startsWith('.')) return false;
    const resolved = path.resolve(fileDir, specifier);
    if (resolved === fromAbs) return true;
    return (
      !specifierHasExtension(specifier) &&
      OMITTABLE_EXT.test(fromAbs) &&
      resolved === stripExt(fromAbs)
    );
  };

  // Preserves the original specifier's extension style (most TS/JS imports
  // omit it; CSS/SCSS imports always include it).
  const newSpecifierFor = (fileDir: string, oldSpecifier: string): string => {
    const relative = toRelativeSpecifier(fileDir, toAbs);
    return specifierHasExtension(oldSpecifier) ? relative : stripExt(relative);
  };

  for (const file of project.getSourceFiles()) {
    const fileDir = path.dirname(file.getFilePath());
    let changed = false;

    for (const importDecl of file.getImportDeclarations()) {
      const specifier = importDecl.getModuleSpecifierValue();
      if (resolves(fileDir, specifier)) {
        importDecl.setModuleSpecifier(newSpecifierFor(fileDir, specifier));
        changed = true;
      }
    }

    for (const exportDecl of file.getExportDeclarations()) {
      const specifier = exportDecl.getModuleSpecifierValue();
      if (specifier && resolves(fileDir, specifier)) {
        exportDecl.setModuleSpecifier(newSpecifierFor(fileDir, specifier));
        changed = true;
      }
    }

    for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expr = call.getExpression();
      const isDynamicImport = expr.getKind() === SyntaxKind.ImportKeyword;
      const isRequire = Node.isIdentifier(expr) && expr.getText() === 'require';
      if (!isDynamicImport && !isRequire) continue;

      const [arg] = call.getArguments();
      if (!arg || !Node.isStringLiteral(arg)) continue;
      const specifier = arg.getLiteralValue();
      if (resolves(fileDir, specifier)) {
        arg.setLiteralValue(newSpecifierFor(fileDir, specifier));
        changed = true;
      }
    }

    if (changed) touched.add(toRelative(projectDir, file.getFilePath()));
  }

  return [...touched];
}

/** Renames files and rewrites relative imports/exports/dynamic-imports/
 * require() calls that reference them. Genuine (non-case-only) TS/JS renames
 * go through ts-morph's `SourceFile.move()`, which handles all reference
 * kinds automatically. Case-only TS/JS renames and all `.css`/`.scss`
 * renames use `retargetReferences` instead — see its doc comment for why.
 * Never touches disk when `dryRun` is true — all edits are in-memory until
 * `project.save()` / `fs.move` are called. */
export async function applyRenamePlan(
  projectDir: string,
  allSourceFiles: string[],
  renames: FileRename[],
  { dryRun, aliases = [] }: { dryRun: boolean; aliases?: readonly ImportAlias[] }
): Promise<RenameResult> {
  const manageable = renames.filter((r) => REWRITABLE_EXT.test(r.from));
  const assetOnly = renames.filter((r) => !REWRITABLE_EXT.test(r.from));

  const tsConfigFilePath = path.join(projectDir, 'tsconfig.json');
  const usedTsconfig = await fs.pathExists(tsConfigFilePath);

  const project = usedTsconfig
    ? new Project({ tsConfigFilePath, skipAddingFilesFromTsConfig: true })
    : new Project({
        compilerOptions: {
          allowJs: true,
          jsx: ts.JsxEmit.React,
          target: ts.ScriptTarget.ES2020,
          module: ts.ModuleKind.ESNext,
          // Without this, extensionless relative imports (e.g. `./App`, the
          // common style in projects without a tsconfig.json) aren't
          // resolved to their source file at all, so ts-morph never links
          // the reference and reference-rewriting on rename silently no-ops.
          moduleResolution: ts.ModuleResolutionKind.Bundler,
        },
      });

  const tsJsFiles = allSourceFiles.filter((f) => REWRITABLE_EXT.test(f));
  project.addSourceFilesAtPaths(
    tsJsFiles.map((f) => path.resolve(projectDir, f))
  );

  const applied: AppliedRename[] = [];
  // ts-morph's `SourceFile.move()`/`project.save()` never actually applies a
  // pure case change on disk — a case-insensitive filesystem (Windows/macOS
  // default) sees old and new path as the same file, so save() ends up
  // writing content to the existing entry without renaming it. These are
  // physically renamed separately, via a real two-hop fs rename, after
  // project.save() — see below.
  const casePhysicalRenames: FileRename[] = [];

  for (const rename of manageable) {
    const fromAbs = path.resolve(projectDir, rename.from);
    const toAbs = path.resolve(projectDir, rename.to);
    const sourceFile = project.getSourceFileOrThrow(fromAbs);

    let referencesUpdated: string[];
    if (isCaseOnlyRename(fromAbs, toAbs)) {
      // Leave the SourceFile at its original path — only retarget what
      // references it. move() can't physically rename it anyway (above),
      // and its own module-specifier recomputation would otherwise leave
      // stale old-cased specifiers in place (case-insensitively "unchanged").
      referencesUpdated = retargetReferences(project, projectDir, fromAbs, toAbs).filter(
        (f) => f !== rename.from
      );
      casePhysicalRenames.push(rename);
    } else {
      // ponytail: re-snapshotting every source file's full text per rename is
      // O(renames * files) — fine for a one-shot CLI command against typical
      // repo sizes; revisit with an incremental diff if this is ever reused
      // in a watch mode / hot path.
      const before = new Map(
        project.getSourceFiles().map((f) => [f, f.getFullText()])
      );
      sourceFile.move(toAbs);
      referencesUpdated = [];
      for (const [file, prevText] of before) {
        if (file === sourceFile) continue;
        if (file.getFullText() !== prevText) {
          referencesUpdated.push(toRelative(projectDir, file.getFilePath()));
        }
      }
    }

    applied.push({ from: rename.from, to: rename.to, referencesUpdated });
  }

  for (const rename of assetOnly) {
    const fromAbs = path.resolve(projectDir, rename.from);
    const toAbs = path.resolve(projectDir, rename.to);
    const referencesUpdated = retargetReferences(project, projectDir, fromAbs, toAbs);
    applied.push({ from: rename.from, to: rename.to, referencesUpdated });
  }

  const renameMap = new Map(
    renames.map((r) => [path.resolve(projectDir, r.from), path.resolve(projectDir, r.to)])
  );
  const recordReference = (fromAbs: string, rel: string): void => {
    const entry = applied.find((a) => path.resolve(projectDir, a.from) === fromAbs);
    if (entry && !entry.referencesUpdated.includes(rel)) entry.referencesUpdated.push(rel);
  };

  // ts-morph rewrites relative imports in TS/JS files, but leaves alias
  // imports (`@/…`, `$lib/…`, `~/…`) and Angular `templateUrl`/`styleUrl`
  // strings pointing at the old name.
  for (const file of project.getSourceFiles()) {
    const fileDir = path.dirname(file.getFilePath());
    let text = file.getFullText();
    const matched: string[] = [];
    for (const rewrite of [
      (t: string) => rewriteComponentUrls(t, fileDir, renameMap),
      (t: string) =>
        aliases.length > 0
          ? rewriteRelativeSpecifiers(t, fileDir, renameMap, { aliases, relative: false })
          : { text: t, changed: false, matched: [] },
    ]) {
      const result = rewrite(text);
      text = result.text;
      matched.push(...result.matched);
    }
    if (matched.length === 0) continue;
    file.replaceWithText(text);
    for (const fromAbs of matched) recordReference(fromAbs, toRelative(projectDir, file.getFilePath()));
  }

  // Component files (.astro/.vue/.svelte) are invisible to ts-morph: rewrite
  // their relative and alias imports of any renamed file textually.
  const componentWrites: { abs: string; text: string }[] = [];
  const componentTexts: { rel: string; text: string }[] = [];
  for (const rel of allSourceFiles.filter((f) => COMPONENT_FILE.test(f))) {
    const abs = path.resolve(projectDir, rel);
    const original = await fs.readFile(abs, 'utf-8');
    const { text, changed, matched } = rewriteRelativeSpecifiers(original, path.dirname(abs), renameMap, {
      aliases,
    });
    componentTexts.push({ rel, text });
    if (!changed) continue;
    componentWrites.push({ abs, text });
    for (const fromAbs of matched) recordReference(fromAbs, rel);
  }

  // Best-effort check for references none of the above caught (e.g. tsconfig
  // `paths` aliases) — surfaced, not hidden.
  const manualCheckNeeded: string[] = [];
  for (const rename of renames) {
    const oldBase = path.basename(rename.from).replace(/\.[^.]+$/, '');
    // With or without the extension: `@/components/MyCard` or `$lib/MyCard.svelte`.
    const pattern = new RegExp(`['"\`][^'"\`]*/${oldBase}(\\.[\\w]+)?['"\`]`);
    const texts = [
      ...project.getSourceFiles().map((file) => ({
        rel: toRelative(projectDir, file.getFilePath()),
        text: file.getFullText(),
      })),
      ...componentTexts,
    ];
    for (const { rel, text } of texts) {
      if (pattern.test(text)) {
        manualCheckNeeded.push(
          `${rel} still references "${oldBase}" — check for a path-alias import that wasn't rewritten`
        );
      }
    }
  }

  if (!dryRun) {
    await project.save();
    // Before the moves below, so a renamed component keeps its rewrites.
    for (const { abs, text } of componentWrites) await fs.writeFile(abs, text, 'utf-8');
    for (const rename of assetOnly) {
      await fs.move(
        path.resolve(projectDir, rename.from),
        path.resolve(projectDir, rename.to)
      );
    }
    for (const rename of casePhysicalRenames) {
      const fromAbs = path.resolve(projectDir, rename.from);
      const toAbs = path.resolve(projectDir, rename.to);
      // A direct rename between paths differing only in case is a no-op on
      // case-insensitive filesystems — routing through a differently-named
      // temp file forces the OS to actually apply the case change.
      const tempAbs = path.join(
        path.dirname(toAbs),
        `__volt_fast_tmp_${Date.now()}_${Math.random().toString(36).slice(2)}${path.extname(toAbs)}`
      );
      await fs.move(fromAbs, tempAbs);
      await fs.move(tempAbs, toAbs);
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
