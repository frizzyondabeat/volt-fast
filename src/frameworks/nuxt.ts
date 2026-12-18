/**
 * Nuxt adapter (Nuxt 4 layout: source under `app/`; Nuxt 3 root layout
 * also handled).
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/nuxt
 *             (`@tailwindcss/vite` under `vite.plugins` and the CSS entry in
 *             `css`, both in nuxt.config)
 *  ESLint   → eslint-plugin-vue as for Vue, with Nuxt's conventions:
 *             auto-imports (so no `no-undef`) and single-word page/layout
 *             names, which @nuxt/eslint-config also allows
 *  Vitest   → https://nuxt.com/docs/getting-started/testing (@nuxt/test-utils,
 *             `environment: 'nuxt'`)
 *  Cypress  → E2E against the dev server on :3000
 *  Jest is not offered: Nuxt's test utilities are Vitest-only.
 */
import consola from 'consola';
import fs from 'fs-extra';
import path from 'path';
import { cypressE2eFiles, firstExisting, injectNestedVitePlugin, stem } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';
import { vueEslint } from './vue.js';

const NUXT_CONFIGS = ['nuxt.config.ts', 'nuxt.config.js', 'nuxt.config.mjs'];

/** Nuxt derives routes, layouts, middleware names, plugin order, and server
 * routes from file names, under `app/` (Nuxt 4) or the root (Nuxt 3). */
function isNuxtProtected(posixPath: string): boolean {
  if (/^(app\/)?(pages|layouts|middleware|plugins)\//.test(posixPath)) return true;
  if (/^server\//.test(posixPath)) return true;
  if (stem(posixPath).startsWith('[')) return true;
  return /^(app\/)?(app|error|app\.config)\.[^/]+$/.test(posixPath);
}

async function patchNuxtConfigForTailwind(projectDir: string, cssPath: string): Promise<FileEntry[]> {
  const configFile = await firstExisting(projectDir, NUXT_CONFIGS);
  if (!configFile) return [];
  let source = await fs.readFile(path.join(projectDir, configFile), 'utf-8');
  const original = source;

  if (!source.includes('@tailwindcss/vite')) {
    const patched = injectNestedVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()', 'defineNuxtConfig');
    if (!patched) {
      consola.warn(
        `Could not add Tailwind to ${configFile} automatically — add tailwindcss() from '@tailwindcss/vite' under vite.plugins.`
      );
      return [];
    }
    source = patched;
  }

  const cssEntry = cssPath.startsWith('.') ? cssPath : `./${cssPath}`;
  if (cssPath && !source.includes(cssEntry.slice(2))) {
    if (/css\s*:\s*\[/.test(source)) {
      source = source.replace(/css\s*:\s*\[/, `css: ['${cssEntry}', `);
    } else {
      source = source.replace(/(defineNuxtConfig\(\s*\{)/, `$1\n  css: ['${cssEntry}'],`);
    }
  }
  return source === original ? [] : [[configFile, source]];
}

function nuxtVitest(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `vitest.config.${hasTs ? 'mts' : 'mjs'}`,
      `import { defineVitestConfig } from '@nuxt/test-utils/config';

// Runs tests inside a Nuxt environment (auto-imports, plugins, runtime config).
export default defineVitestConfig({
  test: {
    environment: 'nuxt',
  },
});
`,
    ],
    [
      `__tests__/example.test.${ext}`,
      `import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';

// Replace with your own component: import MyComponent from '~/components/MyComponent.vue';
const Hello = defineComponent({ setup: () => () => h('h1', 'Hello Nuxt') });

describe('Hello', () => {
  it('renders inside the Nuxt environment', async () => {
    const wrapper = await mountSuspended(Hello);
    expect(wrapper.text()).toContain('Hello Nuxt');
  });
});
`,
    ],
  ];
}

export const nuxt: FrameworkAdapter = {
  id: 'nuxt',
  name: 'Nuxt',
  detect: { configFiles: NUXT_CONFIGS, dependencies: ['nuxt'] },
  usesVite: true,
  ui: 'vue',
  sourceExtensions: ['vue'],
  outputDirs: ['.nuxt', '.output', '.data', 'dist'],
  lintIgnores: [],
  isProtectedFile: isNuxtProtected,
  // `~`/`@` point at the source dir (app/ in Nuxt 4), `~~`/`@@` at the root.
  importAliases: async (projectDir) => {
    const srcDir = (await fs.pathExists(path.join(projectDir, 'app'))) ? 'app' : '.';
    return { '~/': srcDir, '@/': srcDir, '~~/': '.', '@@/': '.' };
  },
  protectedGlobs: [
    '{pages,layouts,middleware,plugins}/**',
    'app/{pages,layouts,middleware,plugins}/**',
    'server/**',
    '**/[[]*',
    '{app,error}.*',
    'app/{app,error}.*',
  ],
  tailwind: {
    cssCandidates: ['./app/assets/css/main.css', './assets/css/main.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchNuxtConfigForTailwind,
    registersCss: true,
  },
  eslint: ({ hasTs }) =>
    vueEslint(hasTs, [
      // Nuxt auto-imports composables and components.
      `{ rules: { 'no-undef': 'off' } }`,
      `{ files: ['**/pages/**/*.vue', '**/layouts/**/*.vue', '**/app.vue', '**/error.vue'], rules: { 'vue/multi-word-component-names': 'off' } }`,
    ]),
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) =>
      runner === 'cypress'
        ? ['cypress']
        : ['vitest', '@nuxt/test-utils', '@vue/test-utils', 'happy-dom'],
    files: async (runner, hasTs) =>
      runner === 'cypress' ? cypressE2eFiles(hasTs, 'http://localhost:3000') : nuxtVitest(hasTs),
  },
  // shadcn-vue is a community port, not part of shadcn/ui.
  shadcn: { supported: false },
};
