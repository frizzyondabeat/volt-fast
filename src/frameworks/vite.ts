/**
 * Vite + React adapter.
 *
 * Test setups:
 *  Vitest  → https://vitest.dev/guide/
 *  Jest    → ts-jest (or babel-jest) + jest-environment-jsdom
 *  Cypress → component testing, https://docs.cypress.io/guides/component-testing/react/overview
 */
import { firstExisting, patchViteConfigForTailwind, reactEslint, VITE_CONFIGS } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

// ---------------------------------------------------------------------------
// Vite + Vitest
// Guide: https://vitest.dev/guide/
// ---------------------------------------------------------------------------
async function viteVitest(
  projectDir: string,
  hasTs: boolean
): Promise<FileEntry[]> {
  // Detect which vite.config extension is present so we can import it correctly
  const viteConfigFile = await firstExisting(projectDir, ['vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs']);
  const viteConfigExt = viteConfigFile ? viteConfigFile.slice('vite.config.'.length) : null;

  // Use mergeConfig to extend the existing Vite config non-destructively
  const configContent = viteConfigExt
    ? `import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config${viteConfigExt === 'ts' ? '' : `.${viteConfigExt}`}';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
  },
}));
`
    : `import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
`;

  const exampleTest = `import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

// Replace with your actual component import
function ExampleComponent() {
  return <h1>Hello World</h1>;
}

describe('ExampleComponent', () => {
  it('renders correctly', () => {
    render(<ExampleComponent />);
    expect(screen.getByRole('heading', { level: 1 })).toBeDefined();
  });
});
`;

  const configFilename = hasTs ? 'vitest.config.ts' : 'vitest.config.js';
  const testExt = hasTs ? 'tsx' : 'jsx';

  return [
    [configFilename, configContent],
    [`__tests__/example.test.${testExt}`, exampleTest],
  ];
}

// ---------------------------------------------------------------------------
// Vite + Jest
// ---------------------------------------------------------------------------
async function viteJest(hasTs: boolean): Promise<FileEntry[]> {
  const jestConfig = hasTs
    ? `import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
};

export default config;
`
    : `/** @type {import('jest').Config} */
const config = {
  testEnvironment: 'jsdom',
  transform: {
    '^.+\\.(js|jsx)$': 'babel-jest',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
};

module.exports = config;
`;

  const jestSetup = hasTs
    ? `import '@testing-library/jest-dom';\n`
    : `require('@testing-library/jest-dom');\n`;

  const exampleTest = hasTs
    ? `import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';

// Replace with your actual component import
function ExampleComponent() {
  return <h1>Hello World</h1>;
}

describe('ExampleComponent', () => {
  it('renders correctly', () => {
    render(<ExampleComponent />);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});
`
    : `require('@testing-library/jest-dom');
const { render, screen } = require('@testing-library/react');

function ExampleComponent() {
  return <h1>Hello World</h1>;
}

describe('ExampleComponent', () => {
  it('renders correctly', () => {
    render(<ExampleComponent />);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});
`;

  const configExt = hasTs ? 'ts' : 'js';
  const testExt = hasTs ? 'tsx' : 'jsx';

  return [
    [`jest.config.${configExt}`, jestConfig],
    [`jest.setup.${configExt}`, jestSetup],
    [`__tests__/example.test.${testExt}`, exampleTest],
  ];
}

// ---------------------------------------------------------------------------
// Vite + Cypress (Component Testing)
// Guide: https://docs.cypress.io/guides/component-testing/react/overview
// Framework: react, Bundler: vite
// ---------------------------------------------------------------------------
async function viteCypress(hasTs: boolean): Promise<FileEntry[]> {
  const ext = hasTs ? 'ts' : 'js';
  const specExt = hasTs ? 'tsx' : 'jsx';

  const cypressConfig = `import { defineConfig } from 'cypress';

export default defineConfig({
  component: {
    devServer: {
      framework: 'react',
      bundler: 'vite',
    },
  },
});
`;

  const supportFile = `// cypress/support/component.${ext}
// Put global config or imports here. This runs before every component test.
import './commands';
`;

  const commandsFile = `// cypress/support/commands.${ext}
// Add custom commands here.
// Cypress.Commands.add('myCommand', () => { ... })
`;

  const exampleSpec = `import { mount } from 'cypress/react';

// Replace with your actual component import
function ExampleComponent() {
  return <h1>Hello World</h1>;
}

describe('ExampleComponent', () => {
  it('renders correctly', () => {
    mount(<ExampleComponent />);
    cy.get('h1').should('contain', 'Hello World');
  });
});
`;

  return [
    [`cypress.config.${ext}`, cypressConfig],
    [`cypress/support/component.${ext}`, supportFile],
    [`cypress/support/commands.${ext}`, commandsFile],
    [`cypress/component/example.cy.${specExt}`, exampleSpec],
  ];
}


export const vite: FrameworkAdapter = {
  id: 'vite',
  name: 'Vite (React)',
  detect: { configFiles: VITE_CONFIGS, dependencies: ['vite'] },
  usesVite: true,
  ui: 'react',
  sourceExtensions: [],
  outputDirs: ['dist'],
  lintIgnores: [],
  isProtectedFile: () => false,
  protectedGlobs: [],
  tailwind: {
    cssCandidates: ['./src/index.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: reactEslint,
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'jest', 'cypress'],
    dependencies: (runner, hasTs) => {
      if (runner === 'cypress') return ['cypress'];
      if (runner === 'vitest') {
        // @vitejs/plugin-react is usually already installed in a Vite React
        // project; listing it keeps the install idempotent.
        return ['vitest', '@vitejs/plugin-react', 'jsdom', '@testing-library/react', '@testing-library/dom'];
      }
      const deps = [
        'jest',
        'jest-environment-jsdom',
        '@testing-library/react',
        '@testing-library/dom',
        '@testing-library/jest-dom',
      ];
      if (hasTs) deps.push('ts-jest', '@types/jest');
      else deps.push('babel-jest', '@babel/core', '@babel/preset-env', '@babel/preset-react');
      return deps;
    },
    files: (runner, hasTs, projectDir) =>
      runner === 'vitest'
        ? viteVitest(projectDir, hasTs)
        : runner === 'cypress'
          ? viteCypress(hasTs)
          : viteJest(hasTs),
  },
  shadcn: { supported: true },
};
