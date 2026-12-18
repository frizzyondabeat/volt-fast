import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectFramework, getFramework } from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { generatePrettierConfig } from '../../src/generators/prettier.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { calculateTestDependencies } from '../../src/utils/test-deps.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-svelte-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const options = (detectedTools: string[], enabledTools = ['eslint']) => ({
  enabledTools,
  detectedTools,
  packageManager: 'pnpm',
  projectDir: makeProject(),
  settings: {},
});

describe('detection', () => {
  it('SvelteKit (by @sveltejs/kit) wins over Svelte; Svelte wins over plain Vite', () => {
    const detect = (entries: string[], deps: Record<string, string>) =>
      detectFramework({ rootEntries: new Set(entries), dependencies: deps }).id;
    expect(detect(['vite.config.ts'], { '@sveltejs/kit': '^3', svelte: '^5', vite: '^8' })).toBe('sveltekit');
    expect(detect(['vite.config.ts', 'svelte.config.js'], { svelte: '^5', vite: '^8' })).toBe('svelte');
    expect(detect(['astro.config.mjs'], { astro: '^7', svelte: '^5' })).toBe('astro');
  });
});

describe('SvelteKit special files', () => {
  const kit = getFramework('sveltekit');
  it.each([
    ['src/routes/+page.svelte', true],
    ['src/routes/blog/[slug]/+page.server.ts', true],
    ['src/routes/api/+server.ts', true],
    ['src/routes/+error.svelte', true],
    ['src/params/Fruit.ts', true],
    ['src/hooks.server.ts', true],
    ['src/service-worker.ts', true],
    ['src/app.d.ts', true],
    ['src/routes/blog/PostCard.svelte', false],
    ['src/lib/components/MyBadge.svelte', false],
  ])('%s protected: %s', (file, expected) => {
    expect(kit.isProtectedFile(file)).toBe(expected);
  });
});

describe('ESLint', () => {
  it('adds eslint-plugin-svelte after typescript-eslint, with the TS parser for .svelte files', async () => {
    const [[, content]] = await generateEslintConfig(options(['sveltekit', 'vite', 'typescript']));
    expect(content).toContain('import svelte from "eslint-plugin-svelte";');
    expect(content.indexOf('...svelte.configs.recommended')).toBeGreaterThan(
      content.indexOf('...tseslint.configs.recommended')
    );
    expect(content).toMatch(/extraFileExtensions: \[".svelte"\],\s*parser: tseslint.parser/);
    expect(content).toContain('ignores: [".svelte-kit/**", "build/**"]');
    // +page.svelte keeps its name, so the filename rule must skip it.
    expect(content).toContain('"**/+*"');
  });

  it('installs the plugin, and no React rules', () => {
    const deps = calculateDependencies(['eslint'], ['svelte', 'vite', 'typescript']);
    expect(deps).toContain('eslint-plugin-svelte');
    expect(deps).not.toContain('eslint-plugin-react@^7.37');
  });
});

describe('Prettier', () => {
  it('adds prettier-plugin-svelte with its parser override, Tailwind plugin last', async () => {
    const [[, content]] = await generatePrettierConfig(options(['sveltekit', 'vite'], ['prettier', 'tailwind']));
    expect(content).toMatch(
      /"@trivago\/prettier-plugin-sort-imports",\s*"prettier-plugin-svelte",\s*"prettier-plugin-tailwindcss",/
    );
    expect(content).toContain('overrides: [{ files: "*.svelte", options: { parser: "svelte" } }]');
    expect(calculateDependencies(['prettier'], ['svelte'])).toContain('prettier-plugin-svelte');
  });

  it('adds prettier-plugin-astro for Astro, and nothing for Next.js', async () => {
    const [[, astro]] = await generatePrettierConfig(options(['astro'], ['prettier']));
    expect(astro).toContain('"prettier-plugin-astro"');
    expect(astro).toContain('parser: "astro"');
    const [[, next]] = await generatePrettierConfig(options(['nextjs'], ['prettier']));
    expect(next).not.toContain('overrides');
  });
});

describe('tests', () => {
  it('Vitest with jsdom and @testing-library/svelte, merged into vite.config', async () => {
    expect(calculateTestDependencies('sveltekit', 'vitest', true)).toEqual([
      'vitest',
      'jsdom',
      '@testing-library/svelte',
    ]);
    const files = await getFramework('sveltekit').test.files(
      'vitest',
      true,
      makeProject({ 'vite.config.ts': 'export default {}' })
    );
    const config = files.find(([f]) => f === 'vitest.config.ts')![1];
    expect(config).toContain("import viteConfig from './vite.config';");
    expect(config).toContain('plugins: [svelteTesting()]');
  });

  it('Cypress: E2E for SvelteKit, component testing for Svelte; no Jest for either', async () => {
    const kit = await getFramework('sveltekit').test.files('cypress', true, makeProject());
    expect(kit.find(([f]) => f === 'cypress.config.ts')![1]).toContain("baseUrl: 'http://localhost:5173'");
    const plain = await getFramework('svelte').test.files('cypress', true, makeProject());
    expect(plain.find(([f]) => f === 'cypress.config.ts')![1]).toContain("framework: 'svelte'");
    expect(() => calculateTestDependencies('svelte', 'jest', true)).toThrow(/vitest, cypress/);
  });
});
