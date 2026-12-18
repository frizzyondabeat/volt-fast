/**
 * Angular adapter (Angular CLI workspaces, `angular.json`).
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/framework-guides/angular
 *             (`@tailwindcss/postcss` in `.postcssrc.json`; `src/styles.css`
 *             is already listed in angular.json)
 *  ESLint   → https://github.com/angular-eslint/angular-eslint (the
 *             `tsRecommended` and `templateRecommended`/`templateAccessibility`
 *             configs, as `ng add angular-eslint` sets up)
 *  Prettier → the built-in `angular` parser for HTML templates, as `ng new`
 *             configures in .prettierrc
 *  Vitest   → https://angular.dev/guide/testing (the Angular CLI's own
 *             `@angular/build:unit-test` builder, the default since Angular
 *             21; Karma projects are switched to it)
 *  Cypress  → E2E against `ng serve`. Cypress component testing needs the
 *             webpack builder, which new projects no longer use.
 *  Jest is not offered: the Angular CLI's experimental Jest builder is
 *  deprecated in favor of Vitest.
 */
import consola from 'consola';
import fs from 'fs-extra';
import path from 'path';
import { cypressE2eFiles, patchPostcssForTailwind } from './shared.js';
import type { FileEntry, FrameworkAdapter } from './types.js';

const UNIT_TEST_BUILDER = '@angular/build:unit-test';

type AngularTarget = { builder?: string; options?: Record<string, unknown> };
type AngularJson = {
  projects?: Record<
    string,
    { projectType?: string; architect?: Record<string, AngularTarget>; targets?: Record<string, AngularTarget> }
  >;
};

/** Pure: points every application's `test` target at the unit-test builder
 * (keeping `tsConfig`). Returns the updated angular.json text, or null when
 * every application already uses it. Also returns builders that need
 * attention. */
export function switchToUnitTestBuilder(source: string): {
  updated: string | null;
  migratedFrom: string[];
} {
  const config = JSON.parse(source) as AngularJson;
  const migratedFrom: string[] = [];
  for (const project of Object.values(config.projects ?? {})) {
    if (project.projectType && project.projectType !== 'application') continue;
    const targets = project.architect ?? project.targets;
    if (!targets) continue;
    const test = targets.test;
    if (test?.builder === UNIT_TEST_BUILDER) continue;
    if (test?.builder) migratedFrom.push(test.builder);
    const tsConfig = test?.options?.tsConfig;
    targets.test = {
      builder: UNIT_TEST_BUILDER,
      ...(typeof tsConfig === 'string' ? { options: { tsConfig } } : {}),
    };
  }
  const changed = JSON.stringify(config) !== JSON.stringify(JSON.parse(source));
  return { updated: changed ? `${JSON.stringify(config, null, 2)}\n` : null, migratedFrom };
}

async function angularVitest(projectDir: string, hasTs: boolean): Promise<FileEntry[]> {
  const files: FileEntry[] = [];
  const angularJsonPath = path.join(projectDir, 'angular.json');
  if (await fs.pathExists(angularJsonPath)) {
    const { updated, migratedFrom } = switchToUnitTestBuilder(await fs.readFile(angularJsonPath, 'utf-8'));
    if (updated) {
      files.push(['angular.json', updated]);
      if (migratedFrom.some((b) => b.includes('karma'))) {
        consola.info(
          'Switched `ng test` from Karma to Vitest. Convert your Jasmine specs with `ng g @schematics/angular:refactor-jasmine-vitest`, then remove the karma and jasmine packages.'
        );
      }
      const pkg = await fs.readJSON(path.join(projectDir, 'package.json')).catch(() => ({}));
      if (!pkg.devDependencies?.['@angular/build'] && !pkg.dependencies?.['@angular/build']) {
        consola.warn(
          'The Vitest builder ships in @angular/build. Install the version matching your Angular release (`ng update` migrates older projects to it).'
        );
      }
    } else {
      consola.info('`ng test` already runs Vitest through the Angular CLI. Adding an example spec only.');
    }
  }
  const example = `src/app/example.spec.${hasTs ? 'ts' : 'js'}`;
  if (!(await fs.pathExists(path.join(projectDir, example)))) {
    files.push([
      example,
      `// Runs with \`ng test\`. Test components with TestBed:
//   await TestBed.configureTestingModule({ imports: [MyComponent] }).compileComponents();
//   const fixture = TestBed.createComponent(MyComponent);
describe('example', () => {
  it('works', () => {
    expect(1 + 1).toBe(2);
  });
});
`,
    ]);
  }
  return files;
}

/** Files referenced by path from angular.json (entry points, global styles,
 * polyfills, environment file replacements) and the HTML shell. */
function isAngularProtected(posixPath: string): boolean {
  if (/^src\/(main|main\.server|server|polyfills|test|styles|index)\.[^/]+$/.test(posixPath)) return true;
  return /^src\/environments\//.test(posixPath) || /^server\.ts$/.test(posixPath);
}

export const angular: FrameworkAdapter = {
  id: 'angular',
  name: 'Angular',
  detect: { configFiles: ['angular.json'], dependencies: ['@angular/core'] },
  usesVite: false,
  ui: 'angular',
  // Component templates are renamed with their component; templateUrl and
  // styleUrl strings are rewritten.
  sourceExtensions: ['html'],
  outputDirs: ['dist', '.angular', 'coverage'],
  lintIgnores: [],
  isProtectedFile: isAngularProtected,
  protectedGlobs: ['src/{main,main.server,server,polyfills,test,styles,index}.*', 'src/environments/**', 'server.ts'],
  tailwind: {
    cssCandidates: ['./src/styles.css'],
    packages: ['@tailwindcss/postcss', 'postcss'],
    patchConfig: (projectDir) => patchPostcssForTailwind(projectDir, '.postcssrc.json'),
    // src/styles.css is in angular.json's global styles already.
    registersCss: true,
  },
  eslint: () => ({
    packages: ['angular-eslint'],
    imports: ["import angular from 'angular-eslint';"],
    entries: [
      `...angular.configs.tsRecommended.map((config) => ({ ...config, files: ['**/*.ts'] }))`,
      `{ files: ['**/*.ts'], processor: angular.processInlineTemplates }`,
      `...[...angular.configs.templateRecommended, ...angular.configs.templateAccessibility].map((config) => ({ ...config, files: ['**/*.html'] }))`,
    ],
  }),
  prettier: { plugins: [], overrides: [{ files: '*.html', parser: 'angular' }] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) => (runner === 'cypress' ? ['cypress'] : ['vitest', 'jsdom']),
    files: (runner, hasTs, projectDir) =>
      runner === 'cypress'
        ? Promise.resolve(cypressE2eFiles(hasTs, 'http://localhost:4200'))
        : angularVitest(projectDir, hasTs),
    // `ng test` runs the unit-test builder, which owns the Vitest config.
    scripts: (runner) =>
      runner === 'vitest'
        ? { test: 'ng test', 'test:run': 'ng test --watch=false', 'test:coverage': 'ng test --watch=false --coverage' }
        : undefined,
  },
  // Spartan UI is a community project, not part of shadcn/ui.
  shadcn: { supported: false },
};
