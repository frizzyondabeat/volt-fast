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
  const block = /plugins\s*:\s*\[/.exec(maskComments(source));
  if (!block) return null;
  const at = block.index + block[0].length;
  const withPlugin = `${source.slice(0, block.index)}plugins: [${call}, ${source.slice(at)}`;
  return source.includes(`'${pkg}'`) || source.includes(`"${pkg}"`)
    ? withPlugin
    : addImportLine(withPlugin, `import ${importName} from '${pkg}';`);
}

/** Adds the `@tailwindcss/vite` plugin to the project's vite.config, as
 * Tailwind's Vite guide does: into the existing `plugins` array, as a new
 * `plugins` option of `defineConfig({ ... })`, or in a new vite.config when
 * the project has none (Vite's vanilla and Lit templates ship without one;
 * Vite loads it in place of its defaults, and a config with only `plugins`
 * changes nothing else). */
export async function patchViteConfigForTailwind(projectDir: string): Promise<FileEntry[]> {
  const configFile = await firstExisting(projectDir, VITE_CONFIGS);
  if (!configFile) {
    const ts = await fs.pathExists(path.join(projectDir, 'tsconfig.json'));
    return [
      [
        ts ? 'vite.config.ts' : 'vite.config.js',
        `import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [tailwindcss()],
});
`,
      ],
    ];
  }
  const source = await fs.readFile(path.join(projectDir, configFile), 'utf-8');
  if (maskComments(source).includes('@tailwindcss/vite')) return [];
  const patched =
    injectVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()') ??
    addPluginsOption(source);
  if (!patched) {
    consola.warn(`No plugins array in ${configFile} — add tailwindcss() from '@tailwindcss/vite' yourself.`);
    return [];
  }
  return [[configFile, patched]];
}

/** Adds `plugins: [tailwindcss()]` as the first option of the first
 * `defineConfig({`, for a config with no plugins yet. */
function addPluginsOption(source: string): string | null {
  const patched = replaceFirstActive(source, /defineConfig\(\s*\{/, (match) => `${match}\n  plugins: [tailwindcss()],`);
  return patched && addImportLine(patched, "import tailwindcss from '@tailwindcss/vite';");
}

export const POSTCSS_CONFIGS = [
  'postcss.config.mjs',
  'postcss.config.js',
  'postcss.config.cjs',
  'postcss.config.ts',
  '.postcssrc.json',
  '.postcssrc',
];

/** `source` with every comment replaced by spaces, so offsets still line up
 * with the original: a match found here is never inside a comment. Strings
 * are kept as they are, so `'//'` in a string does not start a comment. */
export function maskComments(source: string): string {
  return source.replace(
    /(['"`])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match) => (match.startsWith('/') ? match.replace(/[^\n]/g, ' ') : match)
  );
}

/** Replaces the first match of `pattern` outside comments, or returns null
 * when there is none. */
export function replaceFirstActive(
  source: string,
  pattern: RegExp,
  replace: (match: string) => string
): string | null {
  const found = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(maskComments(source));
  if (!found) return null;
  const end = found.index + found[0].length;
  return source.slice(0, found.index) + replace(source.slice(found.index, end)) + source.slice(end);
}

/** The Tailwind CSS 3 PostCSS plugin. Tailwind 4 throws when loaded this
 * way, so it is removed when `@tailwindcss/postcss` takes its place. */
const LEGACY_TAILWIND_ENTRY = /^[ \t]*['"]?tailwindcss['"]?\s*:\s*\{\s*\}\s*,?[ \t]*\r?\n/m;

/** Registers `@tailwindcss/postcss` in the project's PostCSS config, or
 * creates `newFile` with only that plugin when there is no config. JSON
 * configs are parsed (object or array `plugins`); JS configs get the plugin
 * prepended to their active `plugins: {` object. Any other shape is left
 * alone with a warning, since rewriting it blind could break the build. A
 * Tailwind 3 `tailwindcss` entry is removed. */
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
  const isJson = existing === '.postcssrc.json' || (existing === '.postcssrc' && source.trimStart().startsWith('{'));
  if (isJson) {
    try {
      const config = JSON.parse(source);
      const plugins: unknown = config.plugins ?? {};
      if (Array.isArray(plugins)) {
        const kept = plugins.filter((p) => p !== 'tailwindcss');
        if (kept.includes('@tailwindcss/postcss')) return [];
        config.plugins = ['@tailwindcss/postcss', ...kept];
      } else if (plugins && typeof plugins === 'object') {
        const { tailwindcss: _legacy, ...rest } = plugins as Record<string, unknown>;
        if ('@tailwindcss/postcss' in rest) return [];
        config.plugins = { '@tailwindcss/postcss': {}, ...rest };
      } else {
        throw new Error('unrecognized plugins');
      }
      return [[existing, `${JSON.stringify(config, null, 2)}\n`]];
    } catch {
      // fall through to the warning below
    }
  } else {
    const masked = maskComments(source);
    if (masked.includes('@tailwindcss/postcss')) return [];
    const block = /plugins\s*:\s*\{/.exec(masked);
    if (block) {
      const at = block.index + block[0].length;
      let patched = `${source.slice(0, at)}\n    '@tailwindcss/postcss': {},${source.slice(at)}`;
      const legacy = LEGACY_TAILWIND_ENTRY.exec(maskComments(patched));
      if (legacy) patched = patched.slice(0, legacy.index) + patched.slice(legacy.index + legacy[0].length);
      return [[existing, patched]];
    }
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

  const attempts: [RegExp, (match: string) => string][] = [
    // An existing `vite: { ... plugins: [` gets the plugin prepended.
    [/vite\s*:\s*\{[^}]*?plugins\s*:\s*\[/, (m) => `${m}${call}, `],
    // An existing `vite: {` without plugins gets a plugins array.
    [/vite\s*:\s*\{/, (m) => `${m} plugins: [${call}], `],
    // Otherwise add a `vite` key as the first property of the config object.
    [new RegExp(`${defineFn}\\(\\s*\\{\\s*\\}`), (m) => `${m.slice(0, -1).trimEnd()}\n  vite: {\n    plugins: [${call}],\n  },\n}`],
    [new RegExp(`${defineFn}\\(\\s*\\{`), (m) => `${m}\n  vite: {\n    plugins: [${call}],\n  },`],
  ];
  for (const [pattern, replace] of attempts) {
    const patched = replaceFirstActive(source, pattern, replace);
    if (patched !== null) return withImport(patched);
  }
  return null;
}

/** Entry stylesheet names apps commonly use, for projects whose framework
 * is not recognized; the first is created when none exists. */
export const COMMON_CSS_ENTRIES = [
  './src/style.css',
  './src/index.css',
  './src/styles.css',
  './src/global.css',
  './src/app.css',
];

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

/** A vitest.config that extends the project's Vite config. `mergeConfig`
 * rejects function configs (`defineConfig(({ mode }) => ...)`), so the
 * Vite config is resolved first, with Vitest's config environment. The
 * TypeScript variant types the resolver through `vitest/config`, so it
 * passes strict type-checking (create-vue type-checks vitest.config). */
export function vitestConfigExtendingVite(options: {
  viteConfigFile: string;
  ts: boolean;
  /** Other import lines. */
  imports?: string[];
  /** Extra names to import from 'vitest/config'. */
  vitestNames?: string[];
  body: string;
}): string {
  const specifier = `./${options.viteConfigFile.replace(/\.(ts|mts)$/, '')}`;
  const names = [
    ...(options.vitestNames ?? []),
    'defineConfig',
    'mergeConfig',
    ...(options.ts ? ['type ConfigEnv', 'type ViteUserConfigExport'] : []),
  ].join(', ');
  const signature = options.ts ? '(config: ViteUserConfigExport, env: ConfigEnv)' : '(config, env)';
  return `${[...(options.imports ?? []), `import { ${names} } from 'vitest/config';`, `import viteConfig from '${specifier}';`].join('\n')}

// mergeConfig rejects a function config, so resolve the Vite config first.
async function resolveViteConfig${signature} {
  return typeof config === 'function' ? config(env) : config;
}

export default defineConfig(async (env) =>
  mergeConfig(await resolveViteConfig(viteConfig, env), ${options.body.trim().replace(/\n/g, '\n  ')}),
);
`;
}

/** React rules shared by every React framework. */
/** The React Hooks rules alone, for projects on ESLint 10, which
 * eslint-plugin-react does not support. */
export function reactHooksEslint(): EslintContribution {
  return {
    packages: ['eslint-plugin-react-hooks@^7.1'],
    imports: ["import reactHooksPlugin from 'eslint-plugin-react-hooks';"],
    entries: [
      "reactHooksPlugin.configs.flat['recommended-latest']",
      // eslint-plugin-react's preset turns JSX parsing on; without it,
      // plain-JavaScript projects (no typescript-eslint parser) cannot
      // parse .jsx files at all.
      "{ files: ['**/*.jsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }",
    ],
  };
}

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
