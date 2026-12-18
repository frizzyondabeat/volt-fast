import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectFramework, getFramework } from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { generateTailwindConfig } from '../../src/generators/tailwind.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { calculateTestDependencies } from '../../src/utils/test-deps.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-vue-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const detect = (entries: string[], deps: Record<string, string>) =>
  detectFramework({ rootEntries: new Set(entries), dependencies: deps }).id;

const eslintFor = async (detectedTools: string[]) =>
  (
    await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools,
      packageManager: 'pnpm',
      projectDir: makeProject(),
      settings: {},
    })
  )[0][1];

describe('detection', () => {
  it('Nuxt wins over Vue (a Nuxt app depends on vue), Vue wins over plain Vite', () => {
    expect(detect([], { nuxt: '^4', vue: '^3' })).toBe('nuxt');
    expect(detect(['nuxt.config.ts'], {})).toBe('nuxt');
    expect(detect(['vite.config.ts'], { vue: '^3', vite: '^8' })).toBe('vue');
  });

  it('an Astro project with the Vue integration stays Astro', () => {
    expect(detect(['astro.config.mjs'], { astro: '^7', vue: '^3', '@astrojs/vue': '^5' })).toBe('astro');
  });
});

describe('Vue', () => {
  const vue = getFramework('vue');

  it('generates eslint-plugin-vue flat/essential with the TS parser for .vue files', async () => {
    const content = await eslintFor(['vue', 'vite', 'typescript']);
    expect(content).toContain(`...pluginVue.configs["flat/essential"]`);
    expect(content).toContain('parserOptions: { parser: tseslint.parser }');
    expect(content).toContain('...globals.browser');
    expect(content).not.toContain('eslint-plugin-react');
    expect(content.indexOf('...pluginVue')).toBeGreaterThan(content.indexOf('...tseslint.configs.recommended'));
  });

  it('JS Vue projects get no TS parser block', async () => {
    expect(await eslintFor(['vue', 'vite'])).not.toContain('tseslint');
  });

  it('installs eslint-plugin-vue and the Vite Tailwind plugin', () => {
    expect(calculateDependencies(['eslint', 'tailwind'], ['vue', 'vite', 'typescript'])).toEqual(
      expect.arrayContaining(['eslint-plugin-vue', 'globals', 'typescript-eslint', '@tailwindcss/vite'])
    );
  });

  it('Vitest merges into vite.config with @vue/test-utils; Cypress uses Vue component testing; no Jest', async () => {
    expect(vue.test.runners).toEqual(['vitest', 'cypress']);
    expect(calculateTestDependencies('vue', 'vitest', true)).toEqual(['vitest', '@vue/test-utils', 'jsdom']);
    expect(() => calculateTestDependencies('vue', 'jest', true)).toThrow(/Supported runners: vitest, cypress/);
    const files = await vue.test.files('vitest', true, makeProject({ 'vite.config.ts': 'export default {}' }));
    expect(files.find(([f]) => f === 'vitest.config.ts')![1]).toContain("import viteConfig from './vite.config.ts';");
    const cypress = await vue.test.files('cypress', true, makeProject());
    expect(cypress.find(([f]) => f === 'cypress.config.ts')![1]).toContain("framework: 'vue'");
  });

  it('protects nothing (Vue Router maps routes in code) and has no official shadcn/ui', () => {
    expect(vue.isProtectedFile('src/views/HomeView.vue')).toBe(false);
    expect(vue.shadcn.supported).toBe(false);
  });
});

describe('Nuxt', () => {
  const nuxt = getFramework('nuxt');

  it('registers the Vite plugin and the CSS entry in nuxt.config', async () => {
    const dir = makeProject({
      'nuxt.config.ts': "export default defineNuxtConfig({\n  compatibilityDate: '2025-07-15',\n})\n",
    });
    const files = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: ['nuxt', 'vite'],
      packageManager: 'pnpm',
      projectDir: dir,
      settings: {},
    });
    const config = files.find(([f]) => f === 'nuxt.config.ts')![1];
    expect(config).toContain("import tailwindcss from '@tailwindcss/vite';");
    expect(config).toContain("css: ['./app/assets/css/main.css'],");
    expect(config).toContain('plugins: [tailwindcss()]');
    expect(files.map(([f]) => f)).toContain('./app/assets/css/main.css');
  });

  it('adds to an existing css array and is idempotent', async () => {
    const dir = makeProject({
      'nuxt.config.ts': "import tailwindcss from '@tailwindcss/vite';\nexport default defineNuxtConfig({ css: ['~/assets/base.css'], vite: { plugins: [tailwindcss()] } })\n",
    });
    const [[, once]] = await nuxt.tailwind.patchConfig!(dir, './app/assets/css/main.css');
    expect(once).toContain("css: ['./app/assets/css/main.css', '~/assets/base.css']");
    fs.writeFileSync(path.join(dir, 'nuxt.config.ts'), once);
    expect(await nuxt.tailwind.patchConfig!(dir, './app/assets/css/main.css')).toEqual([]);
  });

  it('turns off no-undef (auto-imports) and allows single-word page names', async () => {
    const content = await eslintFor(['nuxt', 'vite', 'typescript']);
    expect(content).toContain(`rules: { "no-undef": "off" }`);
    expect(content).toContain('"vue/multi-word-component-names": "off"');
    expect(content).toContain('ignores: [".nuxt/**", ".output/**", ".data/**", "dist/**"]');
  });

  it.each([
    ['app/pages/AboutUs.vue', true],
    ['pages/blog/[slug].vue', true],
    ['app/layouts/Default.vue', true],
    ['middleware/Auth.ts', true],
    ['app/plugins/01.analytics.ts', true],
    ['server/api/GetUser.ts', true],
    ['app/app.vue', true],
    ['error.vue', true],
    ['app/components/MyBadge.vue', false],
    ['app/composables/UseCounter.ts', false],
  ])('%s protected: %s', (file, expected) => {
    expect(nuxt.isProtectedFile(file)).toBe(expected);
  });

  it('Vitest runs in the Nuxt environment via @nuxt/test-utils', async () => {
    expect(calculateTestDependencies('nuxt', 'vitest', true)).toEqual([
      'vitest',
      '@nuxt/test-utils',
      '@vue/test-utils',
      'happy-dom',
    ]);
    const files = await nuxt.test.files('vitest', true, makeProject());
    expect(files.find(([f]) => f === 'vitest.config.mts')![1]).toContain("environment: 'nuxt'");
  });
});

describe('ESLint filename rule skips framework-required names', () => {
  it('lists the protected globs as ignores on the check-file rule', async () => {
    const content = await eslintFor(['nuxt', 'vite']);
    const ruleBlock = content.slice(content.lastIndexOf('ignores: ['), content.indexOf('plugins: { "check-file"'));
    expect(ruleBlock).toContain('"{pages,layouts,middleware,plugins}/**"');
    expect(ruleBlock).toContain('"**/[[]*"');
  });

  it('a framework with no protected files gets no ignores on the rule', async () => {
    expect(await eslintFor(['vue', 'vite'])).toMatch(/\{\s*plugins: \{ "check-file": checkFile \}/);
  });
});
