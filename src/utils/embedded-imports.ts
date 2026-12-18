/**
 * Textual import rewriting, limited to import positions, for what ts-morph
 * cannot do on a rename: relative imports inside component files it cannot
 * parse (`.astro` frontmatter and `<script>`, `.vue`/`.svelte` `<script>`
 * blocks, `<style>` `@import`s), and alias imports (`@/…`, `$lib/…`, `~/…`)
 * in every file.
 */
import path from 'path';

export const COMPONENT_FILE = /\.(astro|vue|svelte)$/i;

const OMITTABLE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

/** Specifiers in import positions: `from '…'` (import/export), `import '…'`
 * (side effect), `import('…')` (dynamic), `require('…')`, and CSS
 * `@import '…'` / `@import url('…')`. Group 1 is everything before the
 * quote, group 2 the quote, group 3 the specifier. */
const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|@import\s+(?:url\(\s*)?)(['"])([^'"\n]+)\2/g;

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

/** Pure: rewrites relative import specifiers in `text` (a file located in
 * `fileDir`) and, through `aliases`, alias specifiers that resolve to a key
 * of `renames` (absolute old path -> absolute new path). Alias specifiers
 * keep their alias. `relative: false` leaves relative specifiers alone. An extensionless specifier matches a renamed TS/JS
 * file, as bundlers resolve it; the rewritten specifier keeps the original's
 * extension style. */
export function rewriteRelativeSpecifiers(
  text: string,
  fileDir: string,
  renames: ReadonlyMap<string, string>,
  options: { aliases?: readonly ImportAlias[]; relative?: boolean } = {}
): { text: string; changed: boolean; matched: string[] } {
  const { aliases = [], relative = true } = options;
  // Longest prefix first, so `@@/` is tried before `@/`.
  const sortedAliases = [...aliases].sort((a, b) => b.prefix.length - a.prefix.length);
  let changed = false;
  const matched = new Set<string>();
  const next = text.replace(SPECIFIER, (match, prefix: string, quote: string, specifier: string) => {
    let resolved: string;
    let alias: ImportAlias | undefined;
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      if (!relative) return match;
      resolved = path.resolve(fileDir, specifier);
    } else {
      alias = sortedAliases.find((a) => specifier.startsWith(a.prefix));
      if (!alias) return match;
      resolved = path.resolve(alias.target, specifier.slice(alias.prefix.length));
    }
    let source: string | undefined = renames.has(resolved) ? resolved : undefined;
    if (!source && !hasExtension(specifier)) {
      for (const from of renames.keys()) {
        if (OMITTABLE_EXT.test(from) && from.replace(OMITTABLE_EXT, '') === resolved) {
          source = from;
          break;
        }
      }
    }
    if (!source) return match;
    const target = renames.get(source)!;
    matched.add(source);
    let rewritten = alias
      ? `${alias.prefix}${path.relative(alias.target, target).split(path.sep).join('/')}`
      : relativeSpecifier(fileDir, target);
    if (!hasExtension(specifier)) rewritten = rewritten.replace(OMITTABLE_EXT, '');
    changed = true;
    return `${prefix}${quote}${rewritten}${quote}`;
  });
  return { text: next, changed, matched: [...matched] };
}
