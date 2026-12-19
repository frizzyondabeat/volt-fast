import fs from 'fs-extra';
import path from 'path';
import type { FrameworkAdapter } from '../frameworks/index.js';
import { resolveInsideProject } from './path-safety.js';
import { DEFAULT_SOURCE_EXTENSIONS, walkSourceFiles } from './walk-source-files.js';

export const DEFAULT_ASSET_EXTENSIONS = [
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico', 'woff', 'woff2', 'ttf', 'otf',
];
export const DEFAULT_ASSET_SOURCE_EXTENSIONS = [
  ...DEFAULT_SOURCE_EXTENSIONS, 'html', 'json', 'md', 'mdx', 'vue', 'svelte', 'astro',
];
export const DEFAULT_ASSET_DIRS = ['public', 'static', 'assets'];
/** Common build output and tool caches, excluded in every project. */
export const DEFAULT_ASSET_EXCLUDES = ['.next', 'dist', 'build', '.graphify'];

/** The defaults, the detected framework's own output folders anchored at the
 * project root (so `src/out/` is still scanned when Next.js's `out/` is
 * skipped), and `extra`. Only the detected framework's folders count: in a
 * non-Next project, `out/` may be source that references assets. */
export function assetExcludes(framework: FrameworkAdapter, extra: readonly string[] = []): string[] {
  return [...new Set([...DEFAULT_ASSET_EXCLUDES, ...framework.outputDirs.map((dir) => `/${dir}`), ...extra])];
}

export type AssetUsage = {
  assetPath: string;
  directHitFiles: string[];
  dynamicHitFiles: string[];
};

export type AssetScanPlan = {
  used: string[];
  unused: string[];
  sourceOriginal: { asset: string; keptBecause: string[] }[];
  dynamicMaybe: { asset: string; matchedIn: string[] }[];
};

function dirAndStem(assetPath: string): { dir: string; stem: string } {
  const dir = path.posix.dirname(assetPath);
  const base = path.posix.basename(assetPath);
  const dotIndex = base.indexOf('.');
  const stem = dotIndex <= 0 ? base : base.slice(0, dotIndex);
  return { dir, stem };
}

/** Files browsers and platforms request by URL convention, with no
 * reference in source: `/favicon.ico` and the `apple-touch-icon` family,
 * served from the root of a public folder. */
const IMPLICIT_ASSETS = /^(public|static)\/(favicon\.ico|apple-touch-icon(-precomposed)?(-\d+x\d+)?\.png)$/i;

export function isImplicitlyRequested(assetPath: string): boolean {
  return IMPLICIT_ASSETS.test(assetPath);
}

/** Pure: given the full list of asset paths and per-asset usage evidence
 * (already gathered), categorizes each asset. Never resolves ambiguity
 * toward `unused` — that's the only bucket `--fix` deletes. */
export function computeAssetScanPlan(
  assets: string[],
  usage: Map<string, AssetUsage>
): AssetScanPlan {
  const used: string[] = [];
  const unused: string[] = [];
  const sourceOriginal: { asset: string; keptBecause: string[] }[] = [];
  const dynamicMaybe: { asset: string; matchedIn: string[] }[] = [];

  // Referenced assets grouped by folder and stem, for the sibling check.
  const referencedByStem = new Map<string, string[]>();
  for (const asset of assets) {
    if (!(usage.get(asset)?.directHitFiles.length)) continue;
    const { dir, stem } = dirAndStem(asset);
    const key = `${dir}\0${stem}`;
    const group = referencedByStem.get(key);
    if (group) group.push(asset);
    else referencedByStem.set(key, [asset]);
  }

  for (const asset of assets) {
    const info = usage.get(asset);
    if ((info && info.directHitFiles.length > 0) || isImplicitlyRequested(asset)) {
      used.push(asset);
      continue;
    }

    const { dir, stem } = dirAndStem(asset);
    const referencedSiblings = referencedByStem.get(`${dir}\0${stem}`) ?? [];

    if (referencedSiblings.length > 0) {
      sourceOriginal.push({ asset, keptBecause: referencedSiblings });
      continue;
    }

    if (info && info.dynamicHitFiles.length > 0) {
      dynamicMaybe.push({ asset, matchedIn: info.dynamicHitFiles });
      continue;
    }

    unused.push(asset);
  }

  return { used, unused, sourceOriginal, dynamicMaybe };
}

/** Lockfiles are huge and never reference assets. */
const SKIPPED_SOURCE_FILES = /(^|\/)(package-lock|npm-shrinkwrap|composer)\.json$/;

/** A run of filename characters: letters and digits in any script, and
 * `_ @ % + ~ . -` and spaces. A reference is the end of such a run, so
 * `old-logo.png` is not `logo.png` and `hero.png.webp` is not `hero.png`. */
const NAME_RUN = /[\p{L}\p{N}\p{M}_@%+~. -]+/gu;

/** How many space-separated words back a name may start: `space name.png`
 * and `the logo.png` must both index, without quadratic work on prose. */
const MAX_WORDS_PER_NAME = 6;

/** A path built at runtime that may name any asset under `prefix` (URL
 * path, no leading slash) ending in `extension` (null: any). */
type DynamicPattern = { prefix: string; extension: string | null };

/** Pure: the filenames `content` mentions with an asset extension. In
 * each run of filename characters, every space-separated word ending in an
 * asset extension adds itself and the phrases of up to six words ending
 * with it: a name with spaces is ambiguous in prose, so all candidates
 * count. Names are also added
 * decoded (`space%20name.png` is `space name.png`). Leading dots are kept
 * (`/.logo.png`); `./` and `../` end at the slash, so they never reach a
 * name. */
export function referencedNames(content: string, assetExtensions: readonly string[]): Set<string> {
  const exts = new Set(assetExtensions.map((ext) => ext.replace(/^\./, '').toLowerCase()));
  const names = new Set<string>();
  const add = (name: string) => {
    names.add(name);
    if (name.includes('%')) {
      try {
        names.add(decodeURIComponent(name));
      } catch {
        // Not valid percent-encoding: keep the name as written.
      }
    }
  };
  for (const [run] of content.matchAll(NAME_RUN)) {
    if (!run.includes('.')) continue;
    const words = run.split(' ');
    for (let end = 0; end < words.length; end++) {
      // A sentence may end right after a name: `see logo.png.`
      const last = words[end].replace(/\.+$/, '');
      const dot = last.lastIndexOf('.');
      if (dot === -1 || !exts.has(last.slice(dot + 1).toLowerCase())) continue;
      for (let start = Math.max(0, end - MAX_WORDS_PER_NAME + 1); start <= end; start++) {
        const name = [...words.slice(start, end), last].join(' ').trim();
        if (name && !/^\.\.?$/.test(name)) add(name);
      }
    }
  }
  return names;
}

/** Pure: paths `content` builds at runtime that could name assets:
 * template strings (`/icons/${name}.svg`, `/${file}`) and concatenations
 * (`'/icons/' + name`, `'/icons/logo-' + n + '.png'`). Only the static
 * start of the path is known. */
export function dynamicPatterns(content: string, assetExtensions: readonly string[]): DynamicPattern[] {
  const extSet = new Set(assetExtensions.map((ext) => ext.replace(/^\./, '').toLowerCase()));
  const patterns: DynamicPattern[] = [];
  const add = (rawPrefix: string, rawSuffix: string) => {
    const ext = /\.(\w+)(?:[?#].*)?$/.exec(rawSuffix)?.[1]?.toLowerCase() ?? null;
    if (ext !== null && !extSet.has(ext)) return;
    // Only path-like starts: `/`, `./`, `icons/`, `logo-` before an
    // asset extension; not prose.
    if (!/^[\w./@-]*$/.test(rawPrefix) || (!rawPrefix.includes('/') && ext === null)) return;
    patterns.push({ prefix: rawPrefix.replace(/^(\.{0,2}\/)+/, ''), extension: ext });
  };
  for (const [, body] of content.matchAll(/`([^`]*)`/g)) {
    const first = body.indexOf('${');
    if (first === -1) continue;
    add(body.slice(0, first), body.slice(body.lastIndexOf('}') + 1));
  }
  // `'<prefix>' + …`, with the last quoted piece of the same expression as
  // the suffix when there is one: `'/icons/logo-' + n + '.png'`.
  for (const [, , prefix, rest] of content.matchAll(/(['"])([\w./@-]*)\1\s*\+([^;\n]*)/g)) {
    const suffix = [...rest.matchAll(/\+\s*(['"])([^'"\n]*)\1/g)].at(-1)?.[2] ?? '';
    add(prefix, suffix);
  }
  return patterns;
}

/** Impure: one walk over `projectDir` (assets + source extensions together,
 * so results share a root and `--fix` can delete by the same relative
 * path source scanning matched against), partitioned into asset files
 * (under `assetDirs`) and source files (everything else). Each source file
 * is read once, into the asset filenames it mentions and the paths it
 * builds at runtime. For each asset:
 * - a direct hit is a source file naming its basename exactly;
 * - a dynamic hit (kept, for review by hand) is a source file naming it in
 *   other letter case (a broken reference on a case-sensitive server), a
 *   runtime path that could produce its URL, or its folder in a file that
 *   builds paths (a template string or `.replace(`). */
export async function gatherAssetUsage(
  projectDir: string,
  assetDirs: string[],
  assetExtensions: string[],
  sourceExtensions: string[],
  extraExcludes: string[] = []
): Promise<{ assets: string[]; usage: Map<string, AssetUsage> }> {
  const allExtensions = [...new Set([...assetExtensions, ...sourceExtensions])];
  const allFiles = await walkSourceFiles(projectDir, allExtensions, extraExcludes);

  const assetExtSet = new Set(assetExtensions.map((ext) => ext.replace(/^\./, '').toLowerCase()));
  const normalizedAssetDirs = assetDirs.map((dir) => dir.replace(/\/+$/, ''));
  const underAssetDir = (file: string): string | undefined =>
    normalizedAssetDirs.find((dir) => file === dir || file.startsWith(`${dir}/`));

  const assets: string[] = [];
  const sourceFiles: string[] = [];
  for (const file of allFiles) {
    const ext = path.posix.extname(file).slice(1).toLowerCase();
    if (underAssetDir(file) && assetExtSet.has(ext)) {
      assets.push(file);
    } else if (!SKIPPED_SOURCE_FILES.test(file)) {
      sourceFiles.push(file);
    }
  }

  // name -> files naming it; lower-cased name -> files, for case mismatches.
  const byName = new Map<string, Set<string>>();
  const byLowerName = new Map<string, Set<string>>();
  const dynamic: { file: string; pattern: DynamicPattern }[] = [];
  const buildsPaths: { file: string; content: string }[] = [];
  const index = (map: Map<string, Set<string>>, key: string, file: string) => {
    const files = map.get(key);
    if (files) files.add(file);
    else map.set(key, new Set([file]));
  };
  for (const file of sourceFiles) {
    const content = await fs.readFile(path.join(projectDir, file), 'utf-8');
    for (const name of referencedNames(content, assetExtensions)) {
      index(byName, name, file);
      index(byLowerName, name.toLowerCase(), file);
    }
    for (const pattern of dynamicPatterns(content, assetExtensions)) dynamic.push({ file, pattern });
    if (content.includes('`') || content.includes('.replace(')) buildsPaths.push({ file, content });
  }

  // Assets share a few folders: search the path-building files once per folder.
  const filesNamingDir = new Map<string, string[]>();
  const filesNaming = (urlDir: string): string[] => {
    let files = filesNamingDir.get(urlDir);
    if (!files) {
      files = buildsPaths.filter(({ content }) => content.includes(urlDir)).map(({ file }) => file);
      filesNamingDir.set(urlDir, files);
    }
    return files;
  };

  const usage = new Map<string, AssetUsage>();
  for (const asset of assets) {
    const basename = path.posix.basename(asset);
    const matchedAssetDir = underAssetDir(asset)!;
    const urlPath = asset.slice(matchedAssetDir.length + 1);
    const urlDir = path.posix.dirname(urlPath);
    const ext = path.posix.extname(asset).slice(1).toLowerCase();

    const directHitFiles = [...(byName.get(basename) ?? [])];
    const dynamicHits = new Set<string>();
    if (directHitFiles.length === 0) {
      for (const file of byLowerName.get(basename.toLowerCase()) ?? []) dynamicHits.add(file);
      for (const { file, pattern } of dynamic) {
        if (urlPath.startsWith(pattern.prefix) && (pattern.extension === null || pattern.extension === ext)) {
          dynamicHits.add(file);
        }
      }
      if (urlDir !== '.') for (const file of filesNaming(urlDir)) dynamicHits.add(file);
    }

    usage.set(asset, { assetPath: asset, directHitFiles, dynamicHitFiles: [...dynamicHits] });
  }

  return { assets, usage };
}

export type AssetSnapshot = { size: number; mtimeMs: number };

export type DeleteAssetsResult = {
  deleted: string[];
  /** Already gone when deletion was attempted. */
  missing: string[];
  /** Size or mtime changed since the scan, so they were kept. */
  changed: string[];
  /** Unsafe targets (absolute, traversal, outside the project, or not a
   * regular file), never deleted. */
  rejected: { path: string; reason: string }[];
};

/** Records size + mtime of each asset at planning time so `deleteAssets`
 * can refuse to delete a file that changed between scan and deletion. */
export async function snapshotAssets(
  projectDir: string,
  relativePaths: string[]
): Promise<Map<string, AssetSnapshot>> {
  const snapshots = new Map<string, AssetSnapshot>();
  for (const relativePath of relativePaths) {
    const stat = await fs.lstat(path.join(projectDir, relativePath)).catch(() => null);
    if (stat) snapshots.set(relativePath, { size: stat.size, mtimeMs: stat.mtimeMs });
  }
  return snapshots;
}

/** Impure: deletes the given asset paths from disk. Every target is
 * re-validated immediately before deletion: it must resolve inside
 * `projectDir` (no absolute paths, no `..`, no symlinked parent leading
 * outside), and must be a regular file. When `expected` snapshots are given,
 * a file whose size or mtime changed since planning is kept and reported.
 * Kept separate from planning so `--fix` is unit-testable without spawning
 * the CLI. */
export async function deleteAssets(
  projectDir: string,
  relativePaths: string[],
  expected?: Map<string, AssetSnapshot>
): Promise<DeleteAssetsResult> {
  const result: DeleteAssetsResult = { deleted: [], missing: [], changed: [], rejected: [] };

  for (const relativePath of relativePaths) {
    let absolute: string;
    try {
      absolute = await resolveInsideProject(projectDir, relativePath);
    } catch (error) {
      result.rejected.push({
        path: relativePath,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const stat = await fs.lstat(absolute).catch(() => null);
    if (!stat) {
      result.missing.push(relativePath);
      continue;
    }
    if (!stat.isFile()) {
      result.rejected.push({
        path: relativePath,
        reason: stat.isSymbolicLink() ? 'is a symbolic link' : 'is not a regular file',
      });
      continue;
    }
    const before = expected?.get(relativePath);
    if (before && (before.size !== stat.size || before.mtimeMs !== stat.mtimeMs)) {
      result.changed.push(relativePath);
      continue;
    }

    await fs.unlink(absolute);
    result.deleted.push(relativePath);
  }

  return result;
}
