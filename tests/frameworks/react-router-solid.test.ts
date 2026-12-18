import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectFramework, getFramework } from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { calculateTestDependencies } from '../../src/utils/test-deps.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-rr-'));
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
  it('React Router and Remix v2 win over plain Vite React', () => {
    const vite = { vite: '^8', react: '^19' };
    expect(detect(['vite.config.ts', 'react-router.config.ts'], vite)).toBe('react-router');
    expect(detect(['vite.config.ts'], { ...vite, '@react-router/dev': '^8' })).toBe('react-router');
    expect(detect(['vite.config.ts'], { ...vite, '@remix-run/dev': '^2' })).toBe('react-router');
    expect(detect(['vite.config.ts'], vite)).toBe('vite');
  });

  it('SolidStart wins over Solid, Solid over plain Vite, Astro over both', () => {
    expect(detect(['vite.config.ts'], { '@solidjs/start': '^2', 'solid-js': '^1.9', vite: '^8' })).toBe('solidstart');
    expect(detect(['app.config.ts'], { '@solidjs/start': '^1' })).toBe('solidstart');
    expect(detect(['vite.config.ts'], { 'solid-js': '^1.9', vite: '^7' })).toBe('solid');
    expect(detect(['astro.config.mjs'], { astro: '^7', 'solid-js': '^1.9' })).toBe('astro');
  });
});

describe('React Router', () => {
  const rr = getFramework('react-router');

  it.each([
    ['app/routes/home.tsx', true],
    ['app/routes/blog.$slug.tsx', true],
    ['app/root.tsx', true],
    ['app/routes.ts', true],
    ['app/entry.server.tsx', true],
    ['app/components/MyBadge.tsx', false],
    ['app/welcome/Welcome.tsx', false],
  ])('%s protected: %s', (file, expected) => {
    expect(rr.isProtectedFile(file)).toBe(expected);
  });

  it('uses the React rules and allows the empty patterns route modules use', async () => {
    const content = await eslintFor(['react-router', 'vite', 'typescript', 'react']);
    expect(content).toContain('reactPlugin.configs.flat["jsx-runtime"]');
    expect(content).toMatch(/files: \["app\/routes\/\*\*", "app\/root\.\*"\],\s*rules: \{ "no-empty-pattern": "off" \}/);
    expect(content).toContain('ignores: ["build/**", ".react-router/**"]');
  });

  it('writes a standalone vitest.config without the React Router plugin', async () => {
    const files = await rr.test.files('vitest', true, makeProject());
    const config = files.find(([f]) => f === 'vitest.config.ts')![1];
    expect(config).not.toContain('reactRouter');
    expect(config).toContain("'~': fileURLToPath(new URL('./app', import.meta.url))");
    expect(calculateTestDependencies('react-router', 'vitest', true)).toContain('@vitejs/plugin-react');
    expect(() => calculateTestDependencies('react-router', 'jest', true)).toThrow(/vitest, cypress/);
  });

  it('supports shadcn/ui with the alias pointing at app/', () => {
    expect(rr.shadcn).toEqual({ supported: true, srcDir: 'app' });
  });
});

describe('Solid', () => {
  const start = getFramework('solidstart');

  it.each([
    ['src/routes/index.tsx', true],
    ['src/routes/[...404].tsx', true],
    ['src/app.tsx', true],
    ['src/entry-server.tsx', true],
    ['src/middleware/index.ts', true],
    ['src/components/Counter.tsx', false],
  ])('SolidStart: %s protected: %s', (file, expected) => {
    expect(start.isProtectedFile(file)).toBe(expected);
  });

  it('uses eslint-plugin-solid: the typescript config for TS, recommended for JS', async () => {
    expect(await eslintFor(['solid', 'vite', 'typescript'])).toContain(
      'import solid from "eslint-plugin-solid/configs/typescript";'
    );
    expect(await eslintFor(['solid', 'vite'])).toContain('import solid from "eslint-plugin-solid/configs/recommended";');
    expect(calculateDependencies(['eslint'], ['solidstart', 'vite'])).toContain('eslint-plugin-solid');
  });

  it('SolidStart v2 gets Tailwind in vite.config, v1 under vite.plugins in app.config', async () => {
    const v2 = makeProject({ 'vite.config.ts': "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [solidStart()] });\n" });
    const [[v2File, v2Config]] = await start.tailwind.patchConfig!(v2, './src/app.css');
    expect(v2File).toBe('vite.config.ts');
    expect(v2Config).toContain('plugins: [tailwindcss(), solidStart()]');

    const v1 = makeProject({ 'app.config.ts': "import { defineConfig } from '@solidjs/start/config';\nexport default defineConfig({});\n" });
    const [[v1File, v1Config]] = await start.tailwind.patchConfig!(v1, './src/app.css');
    expect(v1File).toBe('app.config.ts');
    expect(v1Config).toContain('plugins: [tailwindcss()]');
    expect(v1Config).toContain("import tailwindcss from '@tailwindcss/vite';");
  });

  it('Vitest with vite-plugin-solid and browser conditions; no Jest; no shadcn/ui', async () => {
    const files = await getFramework('solid').test.files('vitest', true, makeProject());
    const config = files.find(([f]) => f === 'vitest.config.ts')![1];
    expect(config).toContain('plugins: [solid()]');
    expect(config).toContain("conditions: ['development', 'browser']");
    expect(calculateTestDependencies('solid', 'vitest', true)).toEqual([
      'vitest',
      'jsdom',
      '@solidjs/testing-library',
      'vite-plugin-solid',
    ]);
    expect(() => calculateTestDependencies('solidstart', 'jest', true)).toThrow(/vitest, cypress/);
    expect(start.shadcn.supported).toBe(false);
  });
});
