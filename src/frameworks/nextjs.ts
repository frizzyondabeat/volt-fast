/**
 * Next.js adapter.
 *
 * Test setups follow the official guides:
 *  Vitest  → https://nextjs.org/docs/app/guides/testing/vitest
 *  Jest    → https://nextjs.org/docs/app/guides/testing/jest
 *  Cypress → https://nextjs.org/docs/app/guides/testing/cypress (E2E)
 */
import { patchPostcssForTailwind, reactEslint, stem } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

// ---------------------------------------------------------------------------
// Next.js + Vitest
// Guide: https://nextjs.org/docs/app/guides/testing/vitest
// ---------------------------------------------------------------------------
async function nextjsVitest(hasTs: boolean): Promise<FileEntry[]> {
  const configFilename = hasTs ? 'vitest.config.mts' : 'vitest.config.mjs';

  const configContent = hasTs
    ? `import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    environment: 'jsdom',
  },
});
`
    : `import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
  },
});
`;

  const exampleTest = `import { expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';

// Replace with your actual component import
function Page() {
  return <h1>Home</h1>;
}

test('Page', () => {
  render(<Page />);
  expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeDefined();
});
`;

  return [
    [configFilename, configContent],
    [`__tests__/example.test.${hasTs ? 'tsx' : 'jsx'}`, exampleTest],
  ];
}

// ---------------------------------------------------------------------------
// Next.js + Jest
// Guide: https://nextjs.org/docs/app/guides/testing/jest
// ---------------------------------------------------------------------------
async function nextjsJest(hasTs: boolean): Promise<FileEntry[]> {
  const isTs = hasTs;

  const jestConfig = isTs
    ? `import type { Config } from 'jest';
import nextJest from 'next/jest.js';

const createJestConfig = nextJest({
  // Point to the Next.js root so it can load next.config.js and .env files
  dir: './',
});

const config: Config = {
  coverageProvider: 'v8',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
};

export default createJestConfig(config);
`
    : `const nextJest = require('next/jest');

const createJestConfig = nextJest({
  dir: './',
});

/** @type {import('jest').Config} */
const config = {
  coverageProvider: 'v8',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
};

module.exports = createJestConfig(config);
`;

  const jestSetup = isTs
    ? `import '@testing-library/jest-dom';\n`
    : `require('@testing-library/jest-dom');\n`;

  const exampleTest = isTs
    ? `import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';

// Replace with your actual component import
function Page() {
  return <h1>Home</h1>;
}

describe('Page', () => {
  it('renders a heading', () => {
    render(<Page />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toBeInTheDocument();
  });
});
`
    : `import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';

function Page() {
  return <h1>Home</h1>;
}

describe('Page', () => {
  it('renders a heading', () => {
    render(<Page />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toBeInTheDocument();
  });
});
`;

  const configExt = isTs ? 'ts' : 'js';
  const setupExt = isTs ? 'ts' : 'js';
  const testExt = isTs ? 'tsx' : 'jsx';

  return [
    [`jest.config.${configExt}`, jestConfig],
    [`jest.setup.${setupExt}`, jestSetup],
    [`__tests__/example.test.${testExt}`, exampleTest],
  ];
}

// ---------------------------------------------------------------------------
// Next.js + Cypress (E2E)
// Guide: https://nextjs.org/docs/app/guides/testing/cypress
// ---------------------------------------------------------------------------
async function nextjsCypress(hasTs: boolean): Promise<FileEntry[]> {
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

  // cypress/support files are created by `cypress open` on first launch;
  // we scaffold the minimal support file so the project works headlessly too.
  const supportFile = `// cypress/support/e2e.${ext}
// Put global config or imports here. This runs before every test.
`;

  const exampleSpec = `describe('Home page', () => {
  it('should navigate to the home page', () => {
    // Start from the index page
    cy.visit('http://localhost:3000');
    cy.get('h1').should('exist');
  });
});
`;

  return [
    [`cypress.config.${ext}`, cypressConfig],
    [`cypress/support/e2e.${ext}`, supportFile],
    [`cypress/e2e/example.cy.${ext}`, exampleSpec],
  ];
}


/** File conventions of the App Router, meaningful only under `app/`.
 * https://nextjs.org/docs/app/api-reference/file-conventions */
const APP_ROUTER_FILES = new Set([
  'page',
  'layout',
  'route',
  'loading',
  'error',
  'global-error',
  'global-not-found',
  'template',
  'not-found',
  'forbidden',
  'unauthorized',
  'default',
  'opengraph-image',
  'twitter-image',
  'icon',
  'apple-icon',
  'sitemap',
  'robots',
  'manifest',
  'favicon',
]);

/** Files Next finds by name at the project root or in `src/`. */
const ROOT_FILES = new Set(['middleware', 'proxy', 'instrumentation', 'instrumentation-client']);

/** Renaming one of these breaks routing or Next's file conventions. Each
 * name only counts where Next looks for it, so `components/icon.tsx` is an
 * ordinary file. */
function isNextProtected(posixPath: string): boolean {
  const name = stem(posixPath);
  if (/^(src\/)?app\//.test(posixPath) && APP_ROUTER_FILES.has(name)) return true;
  if (/^(src\/)?[^/]+$/.test(posixPath) && ROOT_FILES.has(name)) return true;
  if (/^(src\/)?pages\/(_app|_document|_error)\.[^/]+$/.test(posixPath)) return true;
  return posixPath === 'next-env.d.ts';
}

export const nextjs: FrameworkAdapter = {
  id: 'nextjs',
  name: 'Next.js',
  detect: {
    configFiles: ['next.config.js', 'next.config.mjs', 'next.config.cjs', 'next.config.ts'],
    dependencies: ['next'],
  },
  usesVite: false,
  ui: 'react',
  sourceExtensions: [],
  outputDirs: ['.next', 'out', 'build'],
  lintIgnores: ['next-env.d.ts'],
  protectedGlobs: [
    `app/**/{${[...APP_ROUTER_FILES].join(',')}}.*`,
    `src/app/**/{${[...APP_ROUTER_FILES].join(',')}}.*`,
    `{${[...ROOT_FILES].join(',')}}.*`,
    `src/{${[...ROOT_FILES].join(',')}}.*`,
    'pages/**',
    'src/pages/**',
    'next-env.d.ts',
  ],
  // Pages Router files are routes too: their file name is the URL.
  isProtectedFile: (posixPath) => isNextProtected(posixPath) || /^(src\/)?pages\//.test(posixPath),
  tailwind: {
    cssCandidates: ['./src/app/globals.css', './app/globals.css', './styles/globals.css'],
    // https://tailwindcss.com/docs/installation/framework-guides/nextjs
    packages: ['@tailwindcss/postcss'],
    patchConfig: (projectDir) => patchPostcssForTailwind(projectDir),
  },
  eslint: () => {
    const react = reactEslint();
    return {
      packages: [...react.packages, '@next/eslint-plugin-next'],
      imports: [...react.imports, "import nextPlugin from '@next/eslint-plugin-next';"],
      entries: [
        ...react.entries,
        `{ plugins: { '@next/next': nextPlugin }, rules: { ...nextPlugin.configs.recommended.rules, ...nextPlugin.configs['core-web-vitals'].rules } }`,
      ],
    };
  },
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'jest', 'cypress'],
    dependencies: (runner, hasTs) => {
      if (runner === 'cypress') return ['cypress'];
      if (runner === 'vitest') {
        const deps = ['vitest', '@vitejs/plugin-react', 'jsdom', '@testing-library/react', '@testing-library/dom'];
        if (hasTs) deps.push('vite-tsconfig-paths');
        return deps;
      }
      // `next/jest` ships with `next` itself.
      const deps = [
        'jest',
        'jest-environment-jsdom',
        '@testing-library/react',
        '@testing-library/dom',
        '@testing-library/jest-dom',
      ];
      if (hasTs) deps.push('ts-node', '@types/jest');
      return deps;
    },
    files: (runner, hasTs) =>
      runner === 'vitest' ? nextjsVitest(hasTs) : runner === 'cypress' ? nextjsCypress(hasTs) : nextjsJest(hasTs),
  },
  shadcn: { supported: true },
};
