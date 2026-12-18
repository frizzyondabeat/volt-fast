/**
 * Import rewriting for component files that TypeScript cannot parse:
 * `.astro` (frontmatter and `<script>`), `.vue` and `.svelte` (`<script>`
 * blocks, `<style>` `@import`s). ts-morph only sees `.ts`/`.js` files, so
 * when a file is renamed, relative specifiers inside these files are
 * rewritten here, textually, limited to import positions.
 */
import path from 'path';

export const COMPONENT_FILE = /\.(astro|vue|svelte)$/i;

const OMITTABLE_EXT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

/** Relative specifiers in import positions: `from '…'` (import/export),
 * `import '…'` (side effect), `import('…')` (dynamic), and CSS
 * `@import '…'` / `@import url('…')`. Group 1 is everything before the
 * quote, group 2 the quote, group 3 the specifier. */
const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|@import\s+(?:url\(\s*)?)(['"])(\.{1,2}\/[^'"\n]*)\2/g;

function hasExtension(specifier: string): boolean {
  return (specifier.split('/').pop() ?? '').includes('.');
}

function relativeSpecifier(fromDir: string, targetAbs: string): string {
  const rel = path.relative(fromDir, targetAbs).split(path.sep).join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/** Pure: rewrites relative import specifiers in `text` (a file located in
 * `fileDir`) that resolve to a key of `renames` (absolute old path ->
 * absolute new path). An extensionless specifier matches a renamed TS/JS
 * file, as bundlers resolve it; the rewritten specifier keeps the original's
 * extension style. */
export function rewriteRelativeSpecifiers(
  text: string,
  fileDir: string,
  renames: ReadonlyMap<string, string>
): { text: string; changed: boolean; matched: string[] } {
  let changed = false;
  const matched = new Set<string>();
  const next = text.replace(SPECIFIER, (match, prefix: string, quote: string, specifier: string) => {
    const resolved = path.resolve(fileDir, specifier);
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
    let rewritten = relativeSpecifier(fileDir, target);
    if (!hasExtension(specifier)) rewritten = rewritten.replace(OMITTABLE_EXT, '');
    changed = true;
    return `${prefix}${quote}${rewritten}${quote}`;
  });
  return { text: next, changed, matched: [...matched] };
}
