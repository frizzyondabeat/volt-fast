/**
 * Svelte adapters: SvelteKit, and Svelte on plain Vite (`create-vite
 * --template svelte-ts`).
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/sveltekit
 *             (`@tailwindcss/vite` in vite.config, as `sv add tailwindcss` does)
 *  ESLint   → https://sveltejs.github.io/eslint-plugin-svelte/ (the
 *             `recommended` flat config, typescript-eslint parser for
 *             `<script lang="ts">`, as `sv add eslint` sets up)
 *  Prettier → prettier-plugin-svelte
 *  Vitest   → https://svelte.dev/docs/svelte/testing (jsdom +
 *             @testing-library/svelte, `browser` resolve condition)
 *  Cypress  → component testing for Svelte on Vite; E2E for SvelteKit, which
 *             Cypress component testing does not support
 *  Jest is not offered: the Svelte docs cover Vitest, and Svelte 5 has no
 *  maintained Jest transformer.
 */
import {
  cypressE2eFiles,
  firstExisting,
  patchViteConfigForTailwind,
  stem,
  VITE_CONFIGS,
  vitestConfigExtendingVite,
} from './shared.js';
import type { EslintContribution, FileEntry, FrameworkAdapter } from './types.js';

function svelteEslint(hasTs: boolean): EslintContribution {
  return {
    packages: ['eslint-plugin-svelte'],
    imports: ["import svelte from 'eslint-plugin-svelte';"],
    entries: [
      '...svelte.configs.recommended',
      ...(hasTs
        ? [
            `{ files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'], languageOptions: { parserOptions: { extraFileExtensions: ['.svelte'], parser: tseslint.parser } }, rules: { 'no-undef': 'off' } }`,
          ]
        : []),
    ],
  };
}

async function svelteVitest(projectDir: string, hasTs: boolean): Promise<FileEntry[]> {
  const viteConfig = await firstExisting(projectDir, VITE_CONFIGS);
  const ext = hasTs ? 'ts' : 'js';
  // svelteTesting() resolves Svelte's browser build and cleans up after
  // each test.
  const body = `{
  plugins: [svelteTesting()],
  test: {
    environment: 'jsdom',
  },
}`;
  const svelteTestingImport = "import { svelteTesting } from '@testing-library/svelte/vite';";
  const config = viteConfig
    ? vitestConfigExtendingVite({ viteConfigFile: viteConfig, ts: hasTs, imports: [svelteTestingImport], body })
    : `${svelteTestingImport}\nimport { defineConfig } from 'vitest/config';\n\nexport default defineConfig(${body});\n`;
  return [
    [`vitest.config.${ext}`, config],
    [
      `__tests__/example.test.${ext}`,
      `import { describe, expect, it } from 'vitest';

// Render components with @testing-library/svelte:
//   import { render, screen } from '@testing-library/svelte';
//   import Counter from '../src/lib/Counter.svelte';
//   render(Counter);
describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`,
    ],
  ];
}

function svelteComponentCypress(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `cypress.config.${ext}`,
      `import { defineConfig } from 'cypress';

export default defineConfig({
  component: {
    devServer: {
      framework: 'svelte',
      bundler: 'vite',
    },
  },
});
`,
    ],
    [`cypress/support/component.${ext}`, `// Runs before every component test. Put global config and imports here.\n`],
    [
      `cypress/component/example.cy.${ext}`,
      `// Mount your components with cypress/svelte:
//   import { mount } from 'cypress/svelte';
//   import Counter from '../../src/lib/Counter.svelte';
//   mount(Counter);
describe('example', () => {
  it('works', () => {
    expect(1 + 1).to.equal(2);
  });
});
`,
    ],
  ];
}

const svelteTestDeps = (runner: string): string[] =>
  runner === 'cypress' ? ['cypress'] : ['vitest', 'jsdom', '@testing-library/svelte'];

const sveltePrettier = {
  plugins: ['prettier-plugin-svelte'],
  overrides: [{ files: '*.svelte', parser: 'svelte' }],
};

/** SvelteKit derives routes from `+` files and param matchers from
 * `src/params/` file names; hooks and the service worker are found by name. */
function isKitProtected(posixPath: string): boolean {
  if (stem(posixPath).startsWith('+')) return true;
  if (/^src\/params\//.test(posixPath)) return true;
  return /^src\/(hooks|app|service-worker|instrumentation)\.[^/]+$/.test(posixPath);
}

export const sveltekit: FrameworkAdapter = {
  id: 'sveltekit',
  name: 'SvelteKit',
  // SvelteKit 3 keeps its config in vite.config; svelte.config.js is shared
  // with plain Svelte, so only the dependency identifies SvelteKit.
  detect: { configFiles: [], dependencies: ['@sveltejs/kit'] },
  usesVite: true,
  ui: 'svelte',
  sourceExtensions: ['svelte'],
  outputDirs: ['.svelte-kit', 'build'],
  lintIgnores: [],
  isProtectedFile: isKitProtected,
  protectedGlobs: ['**/+*', 'src/params/**', 'src/{hooks,app,service-worker,instrumentation}.*'],
  // SvelteKit 2's `$lib`; SvelteKit 3's `#lib` comes from package.json
  // `imports`, which every project's aliases already include.
  importAliases: async () => ({ '$lib/': 'src/lib' }),
  tailwind: {
    cssCandidates: ['./src/routes/layout.css', './src/app.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: ({ hasTs }) => svelteEslint(hasTs),
  prettier: sveltePrettier,
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: svelteTestDeps,
    files: (runner, hasTs, projectDir) =>
      runner === 'cypress'
        ? Promise.resolve(cypressE2eFiles(hasTs, 'http://localhost:5173'))
        : svelteVitest(projectDir, hasTs),
  },
  // shadcn-svelte is a community port, not part of shadcn/ui.
  shadcn: { supported: false },
};

export const svelte: FrameworkAdapter = {
  id: 'svelte',
  name: 'Svelte',
  detect: { configFiles: ['svelte.config.js', 'svelte.config.ts'], dependencies: ['svelte'] },
  usesVite: true,
  ui: 'svelte',
  sourceExtensions: ['svelte'],
  outputDirs: ['dist'],
  lintIgnores: [],
  isProtectedFile: () => false,
  protectedGlobs: [],
  tailwind: {
    cssCandidates: ['./src/app.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: ({ hasTs }) => svelteEslint(hasTs),
  prettier: sveltePrettier,
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: svelteTestDeps,
    files: (runner, hasTs, projectDir) =>
      runner === 'cypress' ? Promise.resolve(svelteComponentCypress(hasTs)) : svelteVitest(projectDir, hasTs),
  },
  shadcn: { supported: false },
};
