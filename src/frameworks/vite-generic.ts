/**
 * Vite without a recognized UI framework: Qwik, Lit, Preact, vanilla
 * TypeScript, and anything else that builds with Vite. Only what is true of
 * every Vite project: Tailwind through the Vite plugin, framework-neutral
 * lint rules, Vitest with a DOM, Cypress E2E. No React rules, React testing
 * libraries or shadcn/ui.
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/using-vite
 *  Vitest   → https://vitest.dev/guide/
 *  Cypress  → https://docs.cypress.io/app/end-to-end-testing/writing-your-first-end-to-end-test
 */
import {
  COMMON_CSS_ENTRIES,
  cypressE2eFiles,
  firstExisting,
  noEslint,
  patchViteConfigForTailwind,
  VITE_CONFIGS,
  vitestConfigExtendingVite,
} from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

const VITEST_BODY = `{
  test: {
    environment: 'jsdom',
  },
}`;

async function vitestFiles(projectDir: string, hasTs: boolean): Promise<FileEntry[]> {
  const viteConfigFile = await firstExisting(projectDir, VITE_CONFIGS);
  // Extending vite.config keeps the project's own plugins (Qwik's optimizer,
  // Preact's preset) active in tests.
  const config = viteConfigFile
    ? vitestConfigExtendingVite({ viteConfigFile, ts: hasTs, body: VITEST_BODY })
    : `import { defineConfig } from 'vitest/config';

export default defineConfig(${VITEST_BODY});
`;

  const exampleTest = `import { describe, expect, it } from 'vitest';

describe('example', () => {
  it('renders into the DOM', () => {
    document.body.innerHTML = '<h1>Hello World</h1>';
    expect(document.querySelector('h1')?.textContent).toBe('Hello World');
  });
});
`;
  const ext = hasTs ? 'ts' : 'js';
  return [
    [`vitest.config.${ext}`, config],
    [`__tests__/example.test.${ext}`, exampleTest],
  ];
}

export const viteGeneric: FrameworkAdapter = {
  id: 'vite-generic',
  name: 'Vite (no React)',
  detect: { configFiles: VITE_CONFIGS, dependencies: ['vite'] },
  note: 'No supported UI framework found, so only Vite-wide setup applies (no React, Vue or Svelte rules).',
  usesVite: true,
  ui: null,
  sourceExtensions: [],
  outputDirs: ['dist'],
  lintIgnores: [],
  isProtectedFile: () => false,
  protectedGlobs: [],
  tailwind: {
    // Common entry stylesheet names (vanilla Vite: style.css, Lit and
    // Preact: index.css, Qwik: global.css), so Tailwind goes into the one the
    // app already loads; style.css is created when none exists.
    cssCandidates: COMMON_CSS_ENTRIES,
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: noEslint,
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) => (runner === 'cypress' ? ['cypress'] : ['vitest', 'jsdom']),
    files: async (runner, hasTs, projectDir) =>
      runner === 'cypress' ? cypressE2eFiles(hasTs, 'http://localhost:5173') : vitestFiles(projectDir, hasTs),
  },
  shadcn: { supported: false },
};
