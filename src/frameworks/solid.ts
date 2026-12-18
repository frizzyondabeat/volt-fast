/**
 * Solid adapters: SolidStart (v2 configures itself in vite.config; v1 in
 * app.config through vinxi) and Solid on plain Vite (`create-solid
 * --vanilla`).
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/solidjs
 *             (`@tailwindcss/vite`; SolidStart v1 under `vite.plugins` in
 *             app.config)
 *  ESLint   → https://github.com/solidjs-community/eslint-plugin-solid (the
 *             `typescript` or `recommended` flat config)
 *  Vitest   → https://docs.solidjs.com/guides/testing (vite-plugin-solid,
 *             jsdom, @solidjs/testing-library, browser resolve conditions)
 *  Cypress  → E2E; Cypress component testing does not support Solid
 *  Jest is not offered: the Solid docs cover Vitest.
 */
import fs from 'fs-extra';
import path from 'path';
import {
  cypressE2eFiles,
  firstExisting,
  injectNestedVitePlugin,
  patchViteConfigForTailwind,
  stem,
  VITE_CONFIGS,
} from './shared.js';
import type { EslintContribution, FileEntry, FrameworkAdapter, TestIntegration } from './types.js';

function solidEslint(hasTs: boolean): EslintContribution {
  const config = hasTs ? 'typescript' : 'recommended';
  return {
    packages: ['eslint-plugin-solid'],
    imports: [`import solid from 'eslint-plugin-solid/configs/${config}';`],
    entries: [`{ files: ['**/*.{ts,tsx,js,jsx}'], ...solid }`],
  };
}

function solidVitest(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `vitest.config.${ext}`,
      `import solid from 'vite-plugin-solid';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [solid()],
  resolve: {
    // Resolve Solid's browser build, not its server build.
    conditions: ['development', 'browser'],
  },
  test: {
    environment: 'jsdom',
  },
});
`,
    ],
    [
      `src/example.test.${hasTs ? 'tsx' : 'jsx'}`,
      `import { render, screen } from '@solidjs/testing-library';
import { describe, expect, it } from 'vitest';

function Greeting() {
  return <h1>Hello</h1>;
}

describe('Greeting', () => {
  it('renders', () => {
    render(() => <Greeting />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Hello');
  });
});
`,
    ],
  ];
}

const solidTest = (baseUrl: string): TestIntegration => ({
  runners: ['vitest', 'cypress'],
  dependencies: (runner) =>
    runner === 'cypress' ? ['cypress'] : ['vitest', 'jsdom', '@solidjs/testing-library', 'vite-plugin-solid'],
  files: (runner, hasTs) =>
    Promise.resolve(runner === 'cypress' ? cypressE2eFiles(hasTs, baseUrl) : solidVitest(hasTs)),
});

const APP_CONFIGS = ['app.config.ts', 'app.config.js', 'app.config.mjs'];

/** SolidStart v2 keeps its plugins in vite.config; v1 in app.config's `vite`
 * key. */
async function patchSolidStartForTailwind(projectDir: string): Promise<FileEntry[]> {
  if (await firstExisting(projectDir, VITE_CONFIGS)) return patchViteConfigForTailwind(projectDir);
  const appConfig = await firstExisting(projectDir, APP_CONFIGS);
  if (!appConfig) return [];
  const source = await fs.readFile(path.join(projectDir, appConfig), 'utf-8');
  if (source.includes('@tailwindcss/vite')) return [];
  const patched = injectNestedVitePlugin(source, 'tailwindcss', '@tailwindcss/vite', 'tailwindcss()');
  return patched ? [[appConfig, patched]] : [];
}

/** SolidStart derives routes from file names under src/routes; the app
 * shell, entries and middleware are found by name. */
function isSolidStartProtected(posixPath: string): boolean {
  if (/^src\/routes\//.test(posixPath)) return true;
  if (stem(posixPath).startsWith('[')) return true;
  return /^src\/(app|entry-client|entry-server|global\.d|middleware)\.[^/]+$/.test(posixPath) ||
    /^src\/middleware\//.test(posixPath);
}

export const solidstart: FrameworkAdapter = {
  id: 'solidstart',
  name: 'SolidStart',
  detect: { configFiles: [], dependencies: ['@solidjs/start'] },
  usesVite: true,
  ui: 'solid',
  sourceExtensions: [],
  outputDirs: ['.output', '.vinxi', 'dist'],
  lintIgnores: [],
  isProtectedFile: isSolidStartProtected,
  protectedGlobs: [
    'src/routes/**',
    '**/[[]*',
    'src/{app,entry-client,entry-server,global.d,middleware}.*',
    'src/middleware/**',
  ],
  tailwind: {
    cssCandidates: ['./src/app.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchSolidStartForTailwind,
  },
  eslint: ({ hasTs }) => solidEslint(hasTs),
  prettier: { plugins: [], overrides: [] },
  test: solidTest('http://localhost:3000'),
  // solid-ui is a community port, not part of shadcn/ui.
  shadcn: { supported: false },
};

export const solid: FrameworkAdapter = {
  id: 'solid',
  name: 'Solid',
  detect: { configFiles: [], dependencies: ['solid-js'] },
  usesVite: true,
  ui: 'solid',
  sourceExtensions: [],
  outputDirs: ['dist'],
  lintIgnores: [],
  isProtectedFile: () => false,
  protectedGlobs: [],
  tailwind: {
    cssCandidates: ['./src/index.css', './src/app.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: ({ hasTs }) => solidEslint(hasTs),
  prettier: { plugins: [], overrides: [] },
  test: solidTest('http://localhost:3000'),
  shadcn: { supported: false },
};
