import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectFramework, getFramework } from '../../src/frameworks/index.js';
import { injectNestedVitePlugin } from '../../src/frameworks/shared.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { generateTailwindConfig } from '../../src/generators/tailwind.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';

const astro = getFramework('astro');
const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-astro-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

describe('Astro detection', () => {
  it('detects astro.config or the astro dependency, ahead of Vite and React', () => {
    expect(detectFramework({ rootEntries: new Set(['astro.config.mjs']), dependencies: {} }).id).toBe('astro');
    expect(
      detectFramework({
        rootEntries: new Set(['vite.config.ts']),
        dependencies: { astro: '^7', react: '^19', '@astrojs/react': '^5', vite: '^8' },
      }).id
    ).toBe('astro');
  });
});

describe('Astro special files', () => {
  it.each([
    ['src/pages/index.astro', true],
    ['src/pages/AboutUs.astro', true],
    ['src/pages/api/GetUser.ts', true],
    ['src/components/[Slug].astro', true],
    ['src/middleware.ts', true],
    ['src/content.config.ts', true],
    ['src/env.d.ts', true],
    ['src/actions/index.ts', true],
    ['src/components/MyCard.astro', false],
    ['src/components/pages/MyCard.astro', false],
    ['src/lib/middleware-helpers.ts', false],
  ])('%s protected: %s', (file, expected) => {
    expect(astro.isProtectedFile(file)).toBe(expected);
  });
});

describe('Astro Tailwind', () => {
  it('adds @tailwindcss/vite under vite.plugins, as `astro add tailwind` does', async () => {
    const dir = makeProject({
      'astro.config.mjs': "// @ts-check\nimport { defineConfig } from 'astro/config';\n\nexport default defineConfig({});\n",
    });
    const files = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: ['astro', 'vite'],
      packageManager: 'pnpm',
      projectDir: dir,
      settings: {},
    });
    expect(files.map(([f]) => f).sort()).toEqual(['./src/styles/global.css', 'astro.config.mjs']);
    const config = files.find(([f]) => f === 'astro.config.mjs')![1];
    // `// @ts-check` must stay the first line to keep type-checking on.
    expect(config).toBe(
      "// @ts-check\nimport { defineConfig } from 'astro/config';\nimport tailwindcss from '@tailwindcss/vite';\n\nexport default defineConfig({\n  vite: {\n    plugins: [tailwindcss()],\n  },\n});\n"
    );
    expect(calculateDependencies(['tailwind'], ['astro', 'vite'])).toEqual(['tailwindcss', '@tailwindcss/vite']);
  });

  it.each([
    ['existing vite.plugins', 'defineConfig({ vite: { plugins: [other()] } })', 'vite: { plugins: [tailwindcss(), other()] }'],
    ['existing vite key', 'defineConfig({ vite: { ssr: {} } })', 'vite: { plugins: [tailwindcss()],  ssr: {} }'],
  ])('handles %s', (_name, source, expected) => {
    expect(injectNestedVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()')).toContain(expected);
  });

  it('returns null for a config it does not understand', () => {
    expect(injectNestedVitePlugin('module.exports = config;', 't', 'p', 't()')).toBeNull();
  });
});

describe('Astro ESLint', () => {
  it('adds eslint-plugin-astro after the TypeScript rules (its parser must win for .astro files)', async () => {
    const [[, content]] = await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools: ['astro', 'vite', 'typescript'],
      packageManager: 'pnpm',
      projectDir: makeProject({}),
      settings: {},
    });
    expect(content).toContain('import eslintPluginAstro from "eslint-plugin-astro";');
    expect(content.indexOf('...eslintPluginAstro.configs.recommended')).toBeGreaterThan(
      content.indexOf('...tseslint.configs.recommended')
    );
    expect(content).toContain('ignores: ["dist/**", ".astro/**"]');
    expect(content).not.toContain('eslint-plugin-react');
    expect(calculateDependencies(['eslint'], ['astro', 'typescript'])).toEqual(
      expect.arrayContaining(['eslint-plugin-astro', '@typescript-eslint/parser', 'typescript-eslint'])
    );
  });

  it('installs ESLint 10, which every eslint-plugin-astro release requires (regression)', () => {
    // npm refused the whole install (ERESOLVE) with eslint@^9.
    const deps = calculateDependencies(['eslint'], ['astro', 'typescript']);
    expect(deps).toEqual(expect.arrayContaining(['eslint@^10', '@eslint/js@^10']));
    expect(deps).not.toContain('eslint@^9');
    expect(deps).not.toContain('@eslint/js@^9');
  });

  it('gives React islands the Hooks rules, not eslint-plugin-react (no ESLint 10 support)', async () => {
    const deps = calculateDependencies(['eslint'], ['astro', 'react']);
    expect(deps).toContain('eslint-plugin-react-hooks@^7.1');
    expect(deps.some((d) => d.startsWith('eslint-plugin-react@'))).toBe(false);
    const [[, content]] = await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools: ['astro', 'vite', 'typescript', 'react'],
      packageManager: 'npm',
      projectDir: makeProject({}),
      settings: {},
    });
    expect(content).toContain('reactHooksPlugin.configs.flat["recommended-latest"]');
    // Without eslint-plugin-react's preset, .jsx needs JSX parsing turned on.
    expect(content).toMatch(/files: \["\*\*\/\*\.jsx"\],\s*languageOptions: \{ parserOptions: \{ ecmaFeatures: \{ jsx: true \} \} \}/);
    expect(content).not.toContain('eslint-plugin-react"');
  });

  it('leaves other frameworks on ESLint 9', () => {
    for (const tools of [['nextjs', 'react'], ['vite', 'react'], ['vue'], ['sveltekit'], ['angular']]) {
      expect(calculateDependencies(['eslint'], tools)).toContain('eslint@^9');
    }
  });
});

describe('Astro tests', () => {
  it('offers Vitest (via getViteConfig) and Cypress, not Jest', async () => {
    expect(astro.test.runners).toEqual(['vitest', 'cypress']);
    const files = await astro.test.files('vitest', true, makeProject({}));
    const config = files.find(([f]) => f === 'vitest.config.mts')![1];
    expect(config).toContain("import { getViteConfig } from 'astro/config';");
    const cypress = await astro.test.files('cypress', true, makeProject({}));
    expect(cypress.find(([f]) => f === 'cypress.config.ts')![1]).toContain("baseUrl: 'http://localhost:4321'");
  });
});
