/** Building blocks shared by several framework adapters. */
import consola from 'consola';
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

/** Inserts `line` after the last top-level single-line import, or after any
 * leading comments (`// @ts-check` must stay first to take effect) when
 * there is no import yet. */
export function addImportLine(source: string, line: string): string {
  const lines = source.split('\n');
  let lastImport = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^import\s.+['"];?\s*$/.test(lines[i])) lastImport = i;
  }
  let at = lastImport + 1;
  if (lastImport === -1) {
    at = 0;
    while (at < lines.length && /^\s*(\/\/.*)?$/.test(lines[at]) && lines[at].trim() !== '') at++;
  }
  lines.splice(at, 0, line);
  return lines.join('\n');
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
    : addImportLine(source, `import ${importName} from '${pkg}';`);
  return withImport.replace(/plugins\s*:\s*\[/, `plugins: [${call}, `);
}

/** Adds the `@tailwindcss/vite` plugin to the project's vite.config. */
export async function patchViteConfigForTailwind(projectDir: string): Promise<FileEntry[]> {
  const configFile = await firstExisting(projectDir, VITE_CONFIGS);
  if (!configFile) return [];
  const source = await fs.readFile(path.join(projectDir, configFile), 'utf-8');
  if (source.includes('@tailwindcss/vite')) return [];
  const patched = injectVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()');
  if (!patched) {
    consola.warn(`No plugins array in ${configFile} — add tailwindcss() from '@tailwindcss/vite' yourself.`);
    return [];
  }
  return [[configFile, patched]];
}

export const POSTCSS_CONFIGS = [
  'postcss.config.mjs',
  'postcss.config.js',
  'postcss.config.cjs',
  'postcss.config.ts',
  '.postcssrc.json',
  '.postcssrc',
];

/** Registers `@tailwindcss/postcss` in the project's PostCSS config, or
 * creates `newFile` with only that plugin when there is no config. An
 * object-style `plugins: {` block (JS) or `"plugins": {` (JSON) gets the
 * plugin prepended; any other shape is left alone with a warning, since
 * rewriting it blind could break the build. */
export async function patchPostcssForTailwind(
  projectDir: string,
  newFile: 'postcss.config.mjs' | '.postcssrc.json' = 'postcss.config.mjs'
): Promise<FileEntry[]> {
  const existing = await firstExisting(projectDir, POSTCSS_CONFIGS);
  if (!existing) {
    return newFile === '.postcssrc.json'
      ? [[newFile, `${JSON.stringify({ plugins: { '@tailwindcss/postcss': {} } }, null, 2)}\n`]]
      : [[newFile, `const config = {\n  plugins: {\n    '@tailwindcss/postcss': {},\n  },\n};\n\nexport default config;\n`]];
  }
  const source = await fs.readFile(path.join(projectDir, existing), 'utf-8');
  if (source.includes('@tailwindcss/postcss')) return [];
  const isJson = existing === '.postcssrc.json' || (existing === '.postcssrc' && source.trimStart().startsWith('{'));
  if (isJson) {
    try {
      const config = JSON.parse(source);
      config.plugins = { '@tailwindcss/postcss': {}, ...(config.plugins ?? {}) };
      return [[existing, `${JSON.stringify(config, null, 2)}\n`]];
    } catch {
      // fall through to the warning below
    }
  } else if (/plugins\s*:\s*\{/.test(source)) {
    return [[existing, source.replace(/plugins\s*:\s*\{/, (match) => `${match}\n    '@tailwindcss/postcss': {},`)]];
  }
  consola.warn(
    `Could not add @tailwindcss/postcss to ${existing} automatically — add it to the plugins list yourself.`
  );
  return [];
}

/** Adds a Vite plugin through a meta-framework config's `vite` key
 * (`astro.config`, `nuxt.config`, `app.config` for SolidStart):
 * `defineConfig({ vite: { plugins: [call] } })`. Returns null when the
 * config's shape is not recognized. */
export function injectNestedVitePlugin(
  source: string,
  importName: string,
  pkg: string,
  call: string,
  defineFn = 'defineConfig'
): string | null {
  const withImport = (text: string): string =>
    text.includes(`'${pkg}'`) || text.includes(`"${pkg}"`)
      ? text
      : addImportLine(text, `import ${importName} from '${pkg}';`);

  // An existing `vite: { ... plugins: [` gets the plugin prepended.
  const vitePlugins = /(vite\s*:\s*\{[^}]*?plugins\s*:\s*\[)/;
  if (vitePlugins.test(source)) return withImport(source.replace(vitePlugins, `$1${call}, `));
  // An existing `vite: {` without plugins gets a plugins array.
  const viteKey = /(vite\s*:\s*\{)/;
  if (viteKey.test(source)) return withImport(source.replace(viteKey, `$1 plugins: [${call}], `));
  // Otherwise add a `vite` key as the first property of the config object.
  const emptyConfig = new RegExp(`(${defineFn}\\(\\s*)\\{\\s*\\}`);
  if (emptyConfig.test(source)) {
    return withImport(source.replace(emptyConfig, `$1{\n  vite: {\n    plugins: [${call}],\n  },\n}`));
  }
  const configCall = new RegExp(`(${defineFn}\\(\\s*\\{)`);
  if (configCall.test(source)) {
    return withImport(source.replace(configCall, `$1\n  vite: {\n    plugins: [${call}],\n  },`));
  }
  return null;
}

/** Cypress E2E scaffold against a dev server at `baseUrl`. */
export function cypressE2eFiles(hasTs: boolean, baseUrl: string): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `cypress.config.${ext}`,
      `import { defineConfig } from 'cypress';

export default defineConfig({
  e2e: {
    baseUrl: '${baseUrl}',
  },
});
`,
    ],
    [`cypress/support/e2e.${ext}`, `// Runs before every E2E spec. Put global config and imports here.\n`],
    [
      `cypress/e2e/example.cy.${ext}`,
      `describe('home page', () => {
  it('loads', () => {
    // Start the dev server first, then run \`cypress run\`.
    cy.visit('/');
    cy.get('body').should('be.visible');
  });
});
`,
    ],
  ];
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
