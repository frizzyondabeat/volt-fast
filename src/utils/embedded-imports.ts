/**
 * Textual import rewriting, limited to import positions, for what ts-morph
 * cannot do on a rename: relative imports inside component files it cannot
 * parse (`.astro` frontmatter and `<script>`, `.vue`/`.svelte` `<script>`
 * blocks, `<style>` `@import`s), alias imports (`@/…`, `$lib/…`, `~/…`) in
 * every file, and Angular `templateUrl`/`styleUrl(s)` paths.
 */
import path from 'path';

export const COMPONENT_FILE = /\.(astro|vue|svelte)$/i;

const OMITTABLE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

/** Specifiers in import positions: `from '…'` (import/export), `import '…'`
 * (side effect), `import('…')` (dynamic), `require('…')`,
 * `require.resolve('…')`, test-runner module mocks (`vi.mock('…')`,
 * `jest.requireActual('…')`), and CSS `@import '…'` / `@import url('…')`.
 * Group 1 is everything before the quote, group 2 the quote, group 3 the
 * specifier. */
const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\brequire(?:\.resolve)?\s*\(\s*|\b(?:vi|jest)\.\w+\s*\(\s*|\bimport\s+|@import\s+(?:url\(\s*)?)(['"])([^'"\n]+)\2/g;

/** Any other quoted relative path that spells out an extension
 * (`new URL('./Logo.svg', import.meta.url)`, a bundler `input`). Matched
 * only when it names a renamed file exactly, so it cannot misfire. */
const QUOTED_PATH = /()(['"`])(\.{1,2}\/[^'"`\n$]+\.\w+(?:[?#][^'"`\n]*)?)\2/g;

/** Under TypeScript's NodeNext resolution, `./util.js` imports `util.ts`. */
const TS_FOR_JS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

/** An import alias: specifiers starting with `prefix` (which ends in `/`,
 * e.g. `@/`, `$lib/`, `~/`) resolve under the absolute directory `target`. */
export type ImportAlias = { prefix: string; target: string };

function hasExtension(specifier: string): boolean {
  return (specifier.split('/').pop() ?? '').includes('.');
}

function relativeSpecifier(fromDir: string, targetAbs: string): string {
  const rel = path.relative(fromDir, targetAbs).split(path.sep).join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

type RewriteOptions = {
  aliases?: readonly ImportAlias[];
  relative?: boolean;
  /** Treat a bare specifier (`app.html`) as relative, as Angular does for
   * component URLs; it stays bare when rewritten. */
  bareIsRelative?: boolean;
};
type RewriteResult = { text: string; changed: boolean; matched: string[] };

/** Replaces every specifier `pattern` captures (group 1 = text before the
 * quote, group 2 = quote, group 3 = specifier) that resolves to a renamed
 * file. */
function rewriteMatches(
  text: string,
  pattern: RegExp,
  fileDir: string,
  renames: ReadonlyMap<string, string>,
  { aliases = [], relative = true, bareIsRelative = false }: RewriteOptions
): RewriteResult {
  // Longest prefix first, so `@@/` is tried before `@/`.
  const sortedAliases = [...aliases].sort((a, b) => b.prefix.length - a.prefix.length);
  let changed = false;
  const matched = new Set<string>();
  const next = text.replace(pattern, (match, prefix: string, quote: string, fullSpecifier: string) => {
    // `./Icon.svg?raw`, `./Page.vue#x`: resolve the path, keep the suffix.
    // From the second character: `#lib/…` is a package.json import alias.
    const queryAt = fullSpecifier.slice(1).search(/[?#]/);
    const suffixAt = queryAt === -1 ? -1 : queryAt + 1;
    const specifier = suffixAt === -1 ? fullSpecifier : fullSpecifier.slice(0, suffixAt);
    const suffix = suffixAt === -1 ? '' : fullSpecifier.slice(suffixAt);
    let resolved: string;
    let alias: ImportAlias | undefined;
    const bare = bareIsRelative && !/^(\.{1,2}\/|\/|[a-z]+:)/i.test(specifier);
    if (specifier.startsWith('./') || specifier.startsWith('../') || bare) {
      if (!relative) return match;
      resolved = path.resolve(fileDir, specifier);
    } else {
      alias = sortedAliases.find((a) => specifier.startsWith(a.prefix));
      if (!alias) return match;
      resolved = path.resolve(alias.target, specifier.slice(alias.prefix.length));
    }
    let source: string | undefined = renames.has(resolved) ? resolved : undefined;
    // `./ApiClient.browser` names `ApiClient.browser.ts`: a dot in the
    // module name is not an extension.
    let omitted = !hasExtension(specifier);
    if (!source) {
      for (const from of renames.keys()) {
        if (OMITTABLE_EXT.test(from) && from.replace(OMITTABLE_EXT, '') === resolved) {
          source = from;
          omitted = true;
          break;
        }
      }
    }
    // `./util.js` written for `util.ts`: keep `.js` in the rewritten one.
    let jsExtension: string | undefined;
    if (!source) {
      const ext = path.extname(resolved).toLowerCase();
      for (const tsExt of TS_FOR_JS[ext] ?? []) {
        const candidate = resolved.slice(0, -ext.length) + tsExt;
        if (renames.has(candidate)) {
          source = candidate;
          jsExtension = path.extname(resolved);
          break;
        }
      }
    }
    if (!source) return match;
    let target = renames.get(source)!;
    if (jsExtension) target = target.slice(0, -path.extname(target).length) + jsExtension;
    matched.add(source);
    let rewritten = alias
      ? `${alias.prefix}${path.relative(alias.target, target).split(path.sep).join('/')}`
      : relativeSpecifier(fileDir, target);
    if (bare) rewritten = rewritten.replace(/^\.\//, '');
    if (omitted) rewritten = rewritten.replace(OMITTABLE_EXT, '');
    changed = true;
    return `${prefix}${quote}${rewritten}${suffix}${quote}`;
  });
  return { text: next, changed, matched: [...matched] };
}

/** Pure: rewrites relative import specifiers in `text` (a file located in
 * `fileDir`) and, through `aliases`, alias specifiers that resolve to a key
 * of `renames` (absolute old path -> absolute new path). Alias specifiers
 * keep their alias. `relative: false` leaves relative specifiers alone. An
 * extensionless specifier matches a renamed TS/JS file, as bundlers resolve
 * it; the rewritten specifier keeps the original's extension style. */
export function rewriteRelativeSpecifiers(
  text: string,
  fileDir: string,
  renames: ReadonlyMap<string, string>,
  options: RewriteOptions = {}
): RewriteResult {
  const imports = rewriteMatches(text, SPECIFIER, fileDir, renames, options);
  if (options.relative === false) return imports;
  const paths = rewriteMatches(imports.text, QUOTED_PATH, fileDir, renames, { ...options, aliases: [] });
  return {
    text: paths.text,
    changed: imports.changed || paths.changed,
    matched: [...new Set([...imports.matched, ...paths.matched])],
  };
}

/** Angular component metadata: `templateUrl: '…'`, `styleUrl: '…'`. */
const COMPONENT_URL = /(\b(?:templateUrl|styleUrl)\s*:\s*)(['"`])([^'"`\n]+)\2/g;
/** `styleUrls: ['…', '…']`, whose items are rewritten one by one. */
const STYLE_URLS = /\bstyleUrls\s*:\s*\[[^\]]*\]/g;
const STRING_ITEM = /(\s*)(['"`])([^'"`\n]+)\2/g;

/** Pure: rewrites the relative template and stylesheet paths in Angular
 * `@Component` metadata, which are strings, not imports, so ts-morph never
 * updates them. */
export function rewriteComponentUrls(
  text: string,
  fileDir: string,
  renames: ReadonlyMap<string, string>
): RewriteResult {
  if (!text.includes('templateUrl') && !text.includes('styleUrl')) {
    return { text, changed: false, matched: [] };
  }
  const options = { bareIsRelative: true };
  const first = rewriteMatches(text, COMPONENT_URL, fileDir, renames, options);
  const matched = new Set(first.matched);
  let changed = first.changed;
  const next = first.text.replace(STYLE_URLS, (block) => {
    const inner = rewriteMatches(block, STRING_ITEM, fileDir, renames, options);
    if (inner.changed) changed = true;
    for (const m of inner.matched) matched.add(m);
    return inner.text;
  });
  return { text: next, changed, matched: [...matched] };
}
