/** Building blocks shared by several framework adapters. */
import fs from 'fs-extra';
import path from 'path';
import type { EslintContribution, FileEntry } from './types.js';

export const VITE_CONFIGS = [
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mjs',
  'vite.config.mts',
  'vite.config.cjs',
];

/** The first of `candidates` that exists in `projectDir`, or null. */
export async function firstExisting(
  projectDir: string,
  candidates: string[]
): Promise<string | null> {
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(projectDir, candidate))) return candidate;
  }
  return null;
}

/** Adds `import <name> from '<pkg>'` at the top of `source` unless the
 * package is already imported, and prepends `<call>` to the first
 * `plugins: [` array. Returns null when the config has no plugins array, so
 * the caller can tell the user to add the plugin by hand. */
export function injectVitePlugin(
  source: string,
  importName: string,
  pkg: string,
  call: string
): string | null {
  if (!/plugins\s*:\s*\[/.test(source)) return null;
  const withImport = source.includes(`'${pkg}'`) || source.includes(`"${pkg}"`)
    ? source
    : `import ${importName} from '${pkg}';\n${source}`;
  return withImport.replace(/plugins\s*:\s*\[/, `plugins: [${call}, `);
}

/** Adds the `@tailwindcss/vite` plugin to the project's vite.config. */
export async function patchViteConfigForTailwind(projectDir: string): Promise<FileEntry[]> {
  const configFile = await firstExisting(projectDir, VITE_CONFIGS);
  if (!configFile) return [];
  const source = await fs.readFile(path.join(projectDir, configFile), 'utf-8');
  if (source.includes('@tailwindcss/vite')) return [];
  const patched = injectVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()');
  return patched ? [[configFile, patched]] : [];
}

/** React rules shared by every React framework. */
export function reactEslint(): EslintContribution {
  return {
    packages: [
      // Pinned to the major version whose flat-config export shape the
      // generated eslint.config.mjs is written against (configs.flat.*
      // being single objects, not arrays; configs.flat['jsx-runtime'] and
      // configs.flat['recommended-latest'] existing at all). An unpinned
      // install would silently pick up a future major release that
      // reshapes these exports again and break generated configs.
      'eslint-plugin-react@^7.37',
      'eslint-plugin-react-hooks@^7.1',
    ],
    imports: [
      "import reactPlugin from 'eslint-plugin-react';",
      "import reactHooksPlugin from 'eslint-plugin-react-hooks';",
    ],
    entries: [
      'reactPlugin.configs.flat.recommended',
      // Every current React scaffold uses the automatic JSX runtime. This
      // must come after `recommended` to turn off its `react-in-jsx-scope`
      // and `jsx-uses-react` rules, which assume the old classic transform.
      "reactPlugin.configs.flat['jsx-runtime']",
      "reactHooksPlugin.configs.flat['recommended-latest']",
    ],
  };
}

export const noEslint = (): EslintContribution => ({ packages: [], imports: [], entries: [] });

/** The part of a basename before its first dot: `page.tsx` -> `page`,
 * `[slug].astro` -> `[slug]`. */
export function stem(posixPath: string): string {
  const base = posixPath.slice(posixPath.lastIndexOf('/') + 1);
  const dot = base.indexOf('.');
  return dot <= 0 ? base : base.slice(0, dot);
}
