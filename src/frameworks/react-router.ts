/**
 * React Router framework mode (React Router 7+, `react-router.config.*`) and
 * Remix v2 (`@remix-run/dev`), whose successor it is. Both keep the app in
 * `app/`, build with the Vite plugin, and use React.
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/react-router
 *             (`@tailwindcss/vite` in vite.config)
 *  ESLint   → React + React Hooks, as for any React app
 *  Vitest   → https://reactrouter.com/start/framework/testing: a separate
 *             vitest.config without the React Router plugin, which does not
 *             run under Vitest; `createRoutesStub` for route components
 *  Cypress  → E2E against the dev server
 *  shadcn/ui → official, https://ui.shadcn.com/docs/installation/react-router
 */
import {
  cypressE2eFiles,
  patchViteConfigForTailwind,
  reactEslint,
} from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

function reactRouterVitest(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `vitest.config.${ext}`,
      `import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Not merged with vite.config: the React Router Vite plugin does not run
// under Vitest.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
  },
});
`,
    ],
    [
      `app/example.test.${hasTs ? 'tsx' : 'jsx'}`,
      `import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

// Test route components with createRoutesStub from 'react-router':
//   const Stub = createRoutesStub([{ path: '/', Component: Home }]);
//   render(<Stub />);
function Greeting() {
  return <h1>Hello</h1>;
}

describe('Greeting', () => {
  it('renders', () => {
    render(<Greeting />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Hello');
  });
});
`,
    ],
  ];
}

/** Route modules are referenced by path from app/routes.ts (or found by file
 * name with flat routes), and the root and entry modules by name. */
function isReactRouterProtected(posixPath: string): boolean {
  return /^app\/routes\//.test(posixPath) || /^app\/(root|routes|entry\.client|entry\.server)\.[^./]+$/.test(posixPath);
}

export const reactRouter: FrameworkAdapter = {
  id: 'react-router',
  name: 'React Router',
  detect: {
    configFiles: ['react-router.config.ts', 'react-router.config.js'],
    dependencies: ['@react-router/dev', '@remix-run/dev'],
  },
  usesVite: true,
  ui: 'react',
  sourceExtensions: [],
  outputDirs: ['build', '.react-router'],
  lintIgnores: [],
  isProtectedFile: isReactRouterProtected,
  protectedGlobs: ['app/routes/**', 'app/{root,routes,entry.client,entry.server}.*'],
  tailwind: {
    cssCandidates: ['./app/app.css', './app/tailwind.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: () => {
    const react = reactEslint();
    return {
      ...react,
      entries: [
        ...react.entries,
        // Route modules type unused arguments with an empty pattern, as the
        // official template does: `export function meta({}: Route.MetaArgs)`.
        `{ files: ['app/routes/**', 'app/root.*'], rules: { 'no-empty-pattern': 'off' } }`,
      ],
    };
  },
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) =>
      runner === 'cypress' ? ['cypress'] : ['vitest', 'jsdom', '@testing-library/react', '@vitejs/plugin-react'],
    files: (runner, hasTs) =>
      Promise.resolve(
        runner === 'cypress' ? cypressE2eFiles(hasTs, 'http://localhost:5173') : reactRouterVitest(hasTs)
      ),
  },
  shadcn: { supported: true, srcDir: 'app' },
};
