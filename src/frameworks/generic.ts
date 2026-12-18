/**
 * Fallback adapter for projects with no recognized framework: plain Vitest,
 * Jest, or Cypress E2E, no framework-specific lint rules.
 */
import { COMMON_CSS_ENTRIES, noEslint, reactEslint } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

// ---------------------------------------------------------------------------
// Generic (non-Next.js, non-Vite) — bare Vitest or Jest
// ---------------------------------------------------------------------------
async function genericVitest(hasTs: boolean): Promise<FileEntry[]> {
  const configContent = `import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
});
`;
  const exampleTest = hasTs
    ? `import { describe, expect, it } from 'vitest';

describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`
    : `import { describe, expect, it } from 'vitest';

describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`;

  const configExt = hasTs ? 'ts' : 'js';
  const testExt = hasTs ? 'ts' : 'js';

  return [
    [`vitest.config.${configExt}`, configContent],
    [`__tests__/example.test.${testExt}`, exampleTest],
  ];
}

async function genericJest(hasTs: boolean): Promise<FileEntry[]> {
  const jestConfig = hasTs
    ? `import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
};

export default config;
`
    : `/** @type {import('jest').Config} */
const config = {
  testEnvironment: 'node',
};

module.exports = config;
`;

  const exampleTest = `describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`;

  const configExt = hasTs ? 'ts' : 'js';
  const testExt = hasTs ? 'ts' : 'js';

  return [
    [`jest.config.${configExt}`, jestConfig],
    [`__tests__/example.test.${testExt}`, exampleTest],
  ];
}

// ---------------------------------------------------------------------------
// Generic + Cypress (E2E only — no framework-specific bundler config)
// ---------------------------------------------------------------------------
async function genericCypress(hasTs: boolean): Promise<FileEntry[]> {
  const ext = hasTs ? 'ts' : 'js';

  const cypressConfig = `import { defineConfig } from 'cypress';

export default defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      // implement node event listeners here
    },
  },
});
`;

  const supportFile = `// cypress/support/e2e.${ext}
// Put global config or imports here.
`;

  const exampleSpec = `describe('example', () => {
  it('visits the app', () => {
    cy.visit('http://localhost:3000');
  });
});
`;

  return [
    [`cypress.config.${ext}`, cypressConfig],
    [`cypress/support/e2e.${ext}`, supportFile],
    [`cypress/e2e/example.cy.${ext}`, exampleSpec],
  ];
}


export const generic: FrameworkAdapter = {
  id: 'generic',
  name: 'Generic',
  detect: { configFiles: [], dependencies: [] },
  usesVite: false,
  ui: null,
  sourceExtensions: [],
  // `build/` is often authored code (scripts) outside a framework.
  outputDirs: ['dist'],
  lintIgnores: [],
  // Overridden in the registry: with no known framework, protect every
  // framework's special files rather than risk breaking one.
  isProtectedFile: () => false,
  protectedGlobs: [],
  // Reuse the app's own entry stylesheet when it has one; styles.css is
  // created otherwise.
  tailwind: {
    cssCandidates: ['./src/styles.css', ...COMMON_CSS_ENTRIES.filter((file) => file !== './src/styles.css')],
    packages: [],
  },
  // An unrecognized React setup (CRA, Gatsby, custom webpack) still gets
  // the React rules.
  eslint: ({ hasReact }) => (hasReact ? reactEslint() : noEslint()),
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'jest', 'cypress'],
    dependencies: (runner, hasTs) => {
      if (runner === 'cypress') return ['cypress'];
      if (runner === 'vitest') return ['vitest'];
      return hasTs ? ['jest', 'ts-jest', '@types/jest'] : ['jest'];
    },
    files: (runner, hasTs) =>
      runner === 'vitest' ? genericVitest(hasTs) : runner === 'cypress' ? genericCypress(hasTs) : genericJest(hasTs),
  },
  // Unknown framework: shadcn/ui is React-only, so offer it only to a React
  // project (CRA, Gatsby, custom webpack) and let its own init decide.
  shadcn: { supported: true, requiresReact: true },
};
