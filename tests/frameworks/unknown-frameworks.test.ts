/**
 * Projects on a framework Volt Fast does not know: a Vite project that is not
 * React (Qwik, Lit, Preact, vanilla) must not get React setup, and a project
 * with no framework must not get shadcn/ui or a silently disconnected
 * Tailwind.
 */
import consola from 'consola';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDoctor } from '../../src/diagnostics/doctor.js';
import {
  assertRunnerSupported,
  detectFramework,
  generic,
  getFramework,
  resolveFramework,
  shadcnSupported,
} from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { generateTailwindConfig } from '../../src/generators/tailwind.js';
import { generateTestConfig } from '../../src/generators/test-setup.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { detectProject } from '../../src/utils/detect-project.js';
import { calculateTestDependencies } from '../../src/utils/test-deps.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-unknown-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
  vi.restoreAllMocks();
});

const QWIK = {
  'package.json': JSON.stringify({ devDependencies: { '@builder.io/qwik': '^1', vite: '^7', typescript: '^5' } }),
  'tsconfig.json': '{}',
  'vite.config.ts':
    "import { defineConfig } from 'vite';\nimport { qwikVite } from '@builder.io/qwik/optimizer';\nexport default defineConfig({ plugins: [qwikVite()] });\n",
};

describe('Vite projects that are not React', () => {
  const signals = (deps: Record<string, string>) => ({
    rootEntries: new Set(['vite.config.ts']),
    dependencies: { vite: '^7', ...deps },
  });

  it.each([
    ['Qwik', { '@builder.io/qwik': '^1' }],
    ['Lit', { lit: '^3' }],
    ['Preact', { preact: '^10', '@preact/preset-vite': '^2' }],
    ['vanilla', {}],
  ])('%s is vite-generic', (_name, deps) => {
    expect(detectFramework(signals(deps)).id).toBe('vite-generic');
  });

  it('Vite + React is still the React adapter', () => {
    expect(detectFramework(signals({ react: '^19', 'react-dom': '^19' })).id).toBe('vite');
  });

  it('known Vite frameworks keep their own adapter', () => {
    expect(detectFramework(signals({ vue: '^3' })).id).toBe('vue');
    expect(detectFramework(signals({ svelte: '^5' })).id).toBe('svelte');
  });

  it('resolveFramework agrees with detection, including old token lists', async () => {
    const { framework, tools } = await detectProject(makeProject(QWIK));
    expect(framework.id).toBe('vite-generic');
    expect(tools).toEqual(['vite-generic', 'vite', 'typescript']);
    expect(resolveFramework(tools).id).toBe('vite-generic');
    // An MCP client that only knows the vite token.
    expect(resolveFramework(['vite']).id).toBe('vite-generic');
    expect(resolveFramework(['vite', 'react']).id).toBe('vite');
  });

  it('gets the Vite Tailwind plugin but no React lint packages', () => {
    const deps = calculateDependencies(['tailwind', 'eslint'], ['vite-generic', 'vite', 'typescript']);
    expect(deps).toContain('@tailwindcss/vite');
    expect(deps).toContain('typescript-eslint');
    expect(deps.some((dep) => dep.startsWith('eslint-plugin-react'))).toBe(false);
  });

  it('generates an ESLint config without React rules', async () => {
    const dir = makeProject(QWIK);
    const [[, content]] = await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools: ['vite-generic', 'vite', 'typescript'],
      packageManager: 'npm',
      projectDir: dir,
      settings: {},
    });
    expect(content).not.toContain('react');
    expect(content).toContain('ignores: ["dist/**"]');
  });

  it('adds Tailwind to the existing vite.config plugins', async () => {
    const dir = makeProject(QWIK);
    const files = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: ['vite-generic', 'vite', 'typescript'],
      packageManager: 'npm',
      projectDir: dir,
      settings: {},
    });
    const viteConfig = files.find(([file]) => file === 'vite.config.ts')?.[1] ?? '';
    expect(viteConfig).toContain('plugins: [tailwindcss(), qwikVite()]');
    expect(files.map(([file]) => file)).toContain('./src/style.css');
  });

  it("puts Tailwind into the app's existing stylesheet (Qwik's src/global.css)", async () => {
    const dir = makeProject({ ...QWIK, 'src/global.css': 'body { margin: 0; }\n' });
    const files = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: ['vite-generic', 'vite', 'typescript'],
      packageManager: 'npm',
      projectDir: dir,
      settings: {},
    });
    expect(files.find(([file]) => file.endsWith('global.css'))?.[1]).toBe(
      '@import "tailwindcss";\n\nbody { margin: 0; }\n'
    );
    expect(files.map(([file]) => file)).not.toContain('./src/style.css');
  });

  it('sets up Vitest with jsdom and no React testing libraries', async () => {
    const deps = calculateTestDependencies('vite-generic', 'vitest', true);
    expect(deps).toEqual(['vitest', 'jsdom']);
    const dir = makeProject(QWIK);
    const files = await generateTestConfig({ projectDir: dir, framework: 'vite-generic', runner: 'vitest', hasTs: true });
    const config = files.find(([file]) => file === 'vitest.config.ts')?.[1] ?? '';
    expect(config).toContain("import viteConfig from './vite.config'");
    expect(config).toContain("environment: 'jsdom'");
    expect(files.map(([, content]) => content).join('\n')).not.toMatch(/react/i);
  });

  it('offers Vitest and Cypress E2E, not Jest', () => {
    const adapter = getFramework('vite-generic');
    expect(adapter.test.runners).toEqual(['vitest', 'cypress']);
    expect(() => assertRunnerSupported(adapter, 'jest')).toThrow(/jest/i);
  });

  it('does not offer shadcn/ui', () => {
    expect(shadcnSupported(getFramework('vite-generic'), ['vite-generic', 'vite'])).toBe(false);
    expect(shadcnSupported(getFramework('vite'), ['vite', 'react'])).toBe(true);
  });

  it('doctor says Vite was found but no supported UI framework', async () => {
    const report = await runDoctor(makeProject(QWIK));
    const finding = report.passed.find((f) => f.code === 'FRAMEWORK_DETECTED');
    expect(finding?.message).toMatch(/^Vite \(no React\) detected\. No supported UI framework found/);
  });
});

describe('projects with no recognized framework', () => {
  it('offers shadcn/ui only when the project depends on react', () => {
    expect(shadcnSupported(generic, ['typescript'])).toBe(false);
    expect(shadcnSupported(generic, ['typescript', 'react'])).toBe(true);
  });

  it('warns that Tailwind is not connected to a build step', async () => {
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {});
    const dir = makeProject({ 'package.json': '{"dependencies":{"express":"^5"}}' });
    const files = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: [],
      packageManager: 'npm',
      projectDir: dir,
      settings: {},
    });
    expect(files.map(([file]) => file)).toEqual(['./src/styles.css']);
    // An existing entry stylesheet is reused instead.
    const withCss = makeProject({ 'package.json': '{}', 'src/index.css': 'h1 {}\n' });
    const reused = await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: [],
      packageManager: 'npm',
      projectDir: withCss,
      settings: {},
    });
    expect(reused.map(([file]) => file)).toEqual(['./src/index.css']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('@tailwindcss/postcss'));
  });

  it('does not warn when the framework connects Tailwind itself', async () => {
    const warn = vi.spyOn(consola, 'warn').mockImplementation(() => {});
    await generateTailwindConfig({
      enabledTools: ['tailwind'],
      detectedTools: ['nextjs'],
      packageManager: 'npm',
      projectDir: makeProject({ 'package.json': '{}' }),
      settings: {},
    });
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('not connected to a build step'));
  });
});
