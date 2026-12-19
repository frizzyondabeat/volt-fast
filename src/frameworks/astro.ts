/**
 * Astro adapter.
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/astro
 *             (`@tailwindcss/vite` under `vite.plugins` in astro.config, as
 *             `astro add tailwind` does)
 *  ESLint   → https://ota-meshi.github.io/eslint-plugin-astro/user-guide/
 *  Vitest   → https://docs.astro.build/en/guides/testing/#vitest
 *             (`getViteConfig` so tests see Astro's Vite setup)
 *  Cypress  → https://docs.astro.build/en/guides/testing/#cypress (E2E)
 *  Jest is not offered: Astro documents no Jest setup, and its Vite-based
 *  pipeline (`.astro` files, `astro:*` virtual modules) does not run under Jest.
 */
import fs from 'fs-extra';
import path from 'path';
import consola from 'consola';
import { cypressE2eFiles, firstExisting, injectNestedVitePlugin, noEslint, stem, reactHooksEslint } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

const ASTRO_CONFIGS = [
  'astro.config.mjs',
  'astro.config.ts',
  'astro.config.mts',
  'astro.config.js',
  'astro.config.cjs',
];

/** Files whose names Astro gives meaning to. Everything under `src/pages/`
 * is a route (its file name is its URL), and `[param]` files are dynamic
 * routes wherever they live. */
function isAstroProtected(posixPath: string): boolean {
  if (/^src\/pages\//.test(posixPath)) return true;
  if (stem(posixPath).startsWith('[')) return true;
  // src/middleware.ts, src/env.d.ts, src/content.config.ts, src/live.config.ts
  if (/^src\/(middleware|env|content|live)\.[^/]+$/.test(posixPath)) return true;
  // src/actions/index.ts
  return /^src\/actions\/index\.[^/]+$/.test(posixPath);
}

async function patchAstroConfigForTailwind(projectDir: string): Promise<FileEntry[]> {
  const configFile = await firstExisting(projectDir, ASTRO_CONFIGS);
  if (!configFile) return [];
  const source = await fs.readFile(path.join(projectDir, configFile), 'utf-8');
  if (source.includes('@tailwindcss/vite')) return [];
  const patched = injectNestedVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()');
  if (!patched) {
    consola.warn(
      `Could not add Tailwind to ${configFile} automatically — add tailwindcss() from '@tailwindcss/vite' under vite.plugins.`
    );
    return [];
  }
  return [[configFile, patched]];
}

function astroVitest(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `vitest.config.${hasTs ? 'mts' : 'mjs'}`,
      `/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

// getViteConfig applies your astro.config (integrations, aliases) to Vitest.
export default getViteConfig({
  test: {},
});
`,
    ],
    [
      `__tests__/example.test.${ext}`,
      `import { describe, expect, it } from 'vitest';

// Render .astro components in tests with the Container API:
// https://docs.astro.build/en/reference/container-reference/
describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`,
    ],
  ];
}

export const astro: FrameworkAdapter = {
  id: 'astro',
  name: 'Astro',
  detect: { configFiles: ASTRO_CONFIGS, dependencies: ['astro'] },
  usesVite: true,
  ui: null,
  sourceExtensions: ['astro'],
  outputDirs: ['dist', '.astro'],
  lintIgnores: [],
  isProtectedFile: isAstroProtected,
  protectedGlobs: ['src/pages/**', '**/[[]*', 'src/{middleware,env,content,live}.*', 'src/actions/index.*'],
  tailwind: {
    cssCandidates: ['./src/styles/global.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchAstroConfigForTailwind,
  },
  eslint: ({ hasTs, hasReact }) => {
    // Every eslint-plugin-astro release since 2.x requires ESLint 10, while
    // eslint-plugin-react stops at ESLint 9 (and crashes on 10). React
    // islands (@astrojs/react) therefore get the Hooks rules only, which
    // support ESLint 10.
    const react = hasReact ? reactHooksEslint() : noEslint();
    return {
      eslintMajor: 10,
      packages: [
        'eslint-plugin-astro',
        // The Astro parser loads @typescript-eslint/parser by name for the
        // frontmatter; strict installs (pnpm) need it declared.
        ...(hasTs ? ['@typescript-eslint/parser'] : []),
        ...react.packages,
      ],
      imports: ["import eslintPluginAstro from 'eslint-plugin-astro';", ...react.imports],
      entries: ['...eslintPluginAstro.configs.recommended', ...react.entries],
    };
  },
  // https://github.com/withastro/prettier-plugin-astro
  prettier: { plugins: ['prettier-plugin-astro'], overrides: [{ files: '*.astro', parser: 'astro' }] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) => (runner === 'cypress' ? ['cypress'] : ['vitest']),
    files: async (runner, hasTs) =>
      runner === 'cypress' ? cypressE2eFiles(hasTs, 'http://localhost:4321') : astroVitest(hasTs),
  },
  // shadcn/ui's official Astro guide (React islands).
  shadcn: { supported: true },
};
