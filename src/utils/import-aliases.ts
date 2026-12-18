import fs from 'fs-extra';
import path from 'path';
import stripJsonComments from 'strip-json-comments';
import type { FrameworkAdapter } from '../frameworks/index.js';
import type { ImportAlias } from './embedded-imports.js';

const TSCONFIGS = ['tsconfig.json', 'tsconfig.app.json'];

/** Pure: wildcard `compilerOptions.paths` entries (`"@/*": ["./src/*"]`) as
 * aliases. Exact (non-wildcard) entries are skipped, as is any entry whose
 * first target is not a wildcard directory. `tsconfigDir` resolves
 * `baseUrl`, which resolves the targets. */
export function aliasesFromTsconfig(tsconfig: unknown, tsconfigDir: string): ImportAlias[] {
  const options = (tsconfig as { compilerOptions?: { baseUrl?: unknown; paths?: unknown } })?.compilerOptions;
  if (!options?.paths || typeof options.paths !== 'object') return [];
  const baseDir = path.resolve(tsconfigDir, typeof options.baseUrl === 'string' ? options.baseUrl : '.');
  const aliases: ImportAlias[] = [];
  for (const [key, targets] of Object.entries(options.paths as Record<string, unknown>)) {
    const first = Array.isArray(targets) ? targets[0] : undefined;
    if (!key.endsWith('/*') || typeof first !== 'string' || !first.endsWith('/*')) continue;
    aliases.push({ prefix: key.slice(0, -1), target: path.resolve(baseDir, first.slice(0, -1)) });
  }
  return aliases;
}

/** Pure: wildcard package.json `imports` (Node subpath imports, e.g.
 * SvelteKit 3's `"#lib/*": "./src/lib/*"`) as aliases. Conditional targets
 * use their `default` (or `import`) entry. */
export function aliasesFromPackageImports(pkg: unknown, projectDir: string): ImportAlias[] {
  const imports = (pkg as { imports?: unknown })?.imports;
  if (!imports || typeof imports !== 'object') return [];
  const aliases: ImportAlias[] = [];
  for (const [key, value] of Object.entries(imports as Record<string, unknown>)) {
    const target =
      typeof value === 'string'
        ? value
        : ((value as Record<string, unknown> | null)?.default ?? (value as Record<string, unknown> | null)?.import);
    if (!key.endsWith('/*') || typeof target !== 'string' || !target.endsWith('/*')) continue;
    aliases.push({ prefix: key.slice(0, -1), target: path.resolve(projectDir, target.slice(0, -1)) });
  }
  return aliases;
}

/** Every import alias the project can use: wildcard tsconfig `paths`,
 * package.json `imports`, and the framework's built-in ones (SvelteKit 2
 * `$lib`, Nuxt `~`, ...). */
export async function loadImportAliases(
  projectDir: string,
  framework: FrameworkAdapter
): Promise<ImportAlias[]> {
  const aliases: ImportAlias[] = [];
  for (const file of TSCONFIGS) {
    const tsconfigPath = path.join(projectDir, file);
    if (!(await fs.pathExists(tsconfigPath))) continue;
    try {
      const raw = await fs.readFile(tsconfigPath, 'utf-8');
      aliases.push(...aliasesFromTsconfig(JSON.parse(stripJsonComments(raw, { trailingCommas: true })), projectDir));
    } catch {
      // An unparseable tsconfig is reported by doctor; renames just skip it.
    }
  }
  try {
    aliases.push(...aliasesFromPackageImports(await fs.readJSON(path.join(projectDir, 'package.json')), projectDir));
  } catch {
    // No or invalid package.json: nothing to add.
  }
  const builtIn = framework.importAliases ? await framework.importAliases(projectDir) : {};
  for (const [prefix, dir] of Object.entries(builtIn)) {
    aliases.push({ prefix, target: path.resolve(projectDir, dir) });
  }
  // First definition of a prefix wins (tsconfig over built-in).
  return aliases.filter((alias, i) => aliases.findIndex((a) => a.prefix === alias.prefix) === i);
}
