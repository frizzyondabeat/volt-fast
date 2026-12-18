import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { switchToUnitTestBuilder } from '../../src/frameworks/angular.js';
import { detectFramework, getFramework } from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { generatePrettierConfig } from '../../src/generators/prettier.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { rewriteComponentUrls } from '../../src/utils/embedded-imports.js';
import { applyRenamePlan } from '../../src/utils/rename-project.js';
import { calculateTestDependencies, testScripts } from '../../src/utils/test-deps.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-ng-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const angular = getFramework('angular');
const options = (enabledTools: string[]) => ({
  enabledTools,
  detectedTools: ['angular', 'typescript'],
  packageManager: 'pnpm',
  projectDir: makeProject(),
  settings: {},
});

describe('detection', () => {
  it('detects angular.json or @angular/core', () => {
    const detect = (entries: string[], deps: Record<string, string>) =>
      detectFramework({ rootEntries: new Set(entries), dependencies: deps }).id;
    expect(detect(['angular.json'], {})).toBe('angular');
    expect(detect([], { '@angular/core': '^22' })).toBe('angular');
  });
});

describe('protected files', () => {
  it.each([
    ['src/main.ts', true],
    ['src/main.server.ts', true],
    ['src/styles.css', true],
    ['src/index.html', true],
    ['src/environments/environment.prod.ts', true],
    ['server.ts', true],
    ['src/app/UserCard.ts', false],
    ['src/app/user-card/UserCard.html', false],
  ])('%s protected: %s', (file, expected) => {
    expect(angular.isProtectedFile(file)).toBe(expected);
  });

  it('scans component templates', () => {
    expect(angular.sourceExtensions).toContain('html');
  });
});

describe('ESLint', () => {
  it('scopes the angular-eslint TS configs to .ts and the template configs to .html', async () => {
    const [[, content]] = await generateEslintConfig(options(['eslint']));
    expect(content).toContain('import angular from "angular-eslint";');
    expect(content).toMatch(/angular\.configs\.tsRecommended\.map\(\(config\) => \(\{\s*\.\.\.config,\s*files: \["\*\*\/\*\.ts"\]/);
    expect(content).toContain('processor: angular.processInlineTemplates');
    expect(content).toMatch(/angular\.configs\.templateAccessibility,?\s*\]\.map/);
    expect(content).toContain('ignores: ["dist/**", ".angular/**", "coverage/**"]');
    expect(calculateDependencies(['eslint'], ['angular', 'typescript'])).toContain('angular-eslint');
  });
});

describe('Tailwind', () => {
  it('creates .postcssrc.json, as the official guide does', async () => {
    const files = await angular.tailwind.patchConfig!(makeProject(), './src/styles.css');
    expect(files).toEqual([['.postcssrc.json', expect.stringContaining('"@tailwindcss/postcss": {}')]]);
    expect(calculateDependencies(['tailwind'], ['angular'])).toEqual(
      expect.arrayContaining(['tailwindcss', '@tailwindcss/postcss', 'postcss'])
    );
  });

  it('merges into an existing .postcssrc.json', async () => {
    const dir = makeProject({ '.postcssrc.json': '{ "plugins": { "autoprefixer": {} } }' });
    const [[, content]] = await angular.tailwind.patchConfig!(dir, './src/styles.css');
    expect(JSON.parse(content).plugins).toEqual({ '@tailwindcss/postcss': {}, autoprefixer: {} });
  });
});

describe('Prettier', () => {
  it('formats templates with the angular parser', async () => {
    const [[, content]] = await generatePrettierConfig(options(['prettier']));
    expect(content).toContain('overrides: [{ files: "*.html", options: { parser: "angular" } }]');
  });
});

describe('tests', () => {
  const karmaJson = JSON.stringify({
    projects: {
      web: {
        projectType: 'application',
        architect: {
          test: {
            builder: '@angular-devkit/build-angular:karma',
            options: { tsConfig: 'tsconfig.spec.json', karmaConfig: 'karma.conf.js', polyfills: ['zone.js'] },
          },
        },
      },
      ui: { projectType: 'library', architect: { test: { builder: '@angular-devkit/build-angular:karma' } } },
    },
  });

  it('switches Karma applications to the unit-test builder, keeping tsConfig, leaving libraries alone', () => {
    const { updated, migratedFrom } = switchToUnitTestBuilder(karmaJson);
    const config = JSON.parse(updated!);
    expect(config.projects.web.architect.test).toEqual({
      builder: '@angular/build:unit-test',
      options: { tsConfig: 'tsconfig.spec.json' },
    });
    expect(config.projects.ui.architect.test.builder).toBe('@angular-devkit/build-angular:karma');
    expect(migratedFrom).toEqual(['@angular-devkit/build-angular:karma']);
  });

  it('changes nothing when ng new already set up Vitest', () => {
    const current = JSON.stringify({
      projects: { app: { projectType: 'application', architect: { test: { builder: '@angular/build:unit-test' } } } },
    });
    expect(switchToUnitTestBuilder(current).updated).toBeNull();
  });

  it('writes angular.json and an example spec; keeps an existing spec', async () => {
    const dir = makeProject({ 'angular.json': karmaJson, 'package.json': '{"devDependencies":{"@angular/build":"^22"}}' });
    const files = await angular.test.files('vitest', true, dir);
    expect(files.map(([f]) => f)).toEqual(['angular.json', 'src/app/example.spec.ts']);
    fs.outputFileSync(path.join(dir, 'src/app/example.spec.ts'), '');
    fs.writeFileSync(path.join(dir, 'angular.json'), files[0][1]);
    expect(await angular.test.files('vitest', true, dir)).toEqual([]);
  });

  it('runs tests through ng test, with Vitest and jsdom; Cypress E2E on :4200; no Jest', async () => {
    expect(testScripts('vitest', 'angular')).toEqual({
      test: 'ng test',
      'test:run': 'ng test --watch=false',
      'test:coverage': 'ng test --watch=false --coverage',
    });
    expect(testScripts('vitest', 'vite').test).toBe('vitest');
    expect(calculateTestDependencies('angular', 'vitest', true)).toEqual(['vitest', 'jsdom']);
    const cypress = await angular.test.files('cypress', true, makeProject());
    expect(cypress[0][1]).toContain("baseUrl: 'http://localhost:4200'");
    expect(() => calculateTestDependencies('angular', 'jest', true)).toThrow(/vitest, cypress/);
    expect(angular.shadcn.supported).toBe(false);
  });
});

describe('component URL rewriting', () => {
  const root = path.resolve('/project/src/app/card');
  const renames = new Map([
    [path.join(root, 'UserCard.html'), path.join(root, 'user-card.html')],
    [path.join(root, 'UserCard.css'), path.join(root, 'user-card.css')],
  ]);

  it('rewrites templateUrl, styleUrl and every styleUrls item, keeping bare paths bare', () => {
    const { text, matched } = rewriteComponentUrls(
      `@Component({\n  templateUrl: './UserCard.html',\n  styleUrl: "UserCard.css",\n  styleUrls: ['./base.css', './UserCard.css'],\n})`,
      root,
      renames
    );
    expect(text).toBe(
      `@Component({\n  templateUrl: './user-card.html',\n  styleUrl: "user-card.css",\n  styleUrls: ['./base.css', './user-card.css'],\n})`
    );
    expect(matched).toHaveLength(2);
  });

  it('leaves files without component metadata untouched', () => {
    expect(rewriteComponentUrls(`const url = './UserCard.html';`, root, renames).changed).toBe(false);
  });

  it('renames a template and stylesheet end to end and updates the component', async () => {
    const dir = makeProject({
      'src/app/card/user-card.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-card', templateUrl: './UserCard.html', styleUrls: ['./UserCard.css'] })\nexport class UserCard {}\n`,
      'src/app/card/UserCard.html': '<p></p>\n',
      'src/app/card/UserCard.css': 'p {}\n',
    });
    const result = await applyRenamePlan(
      dir,
      ['src/app/card/user-card.ts', 'src/app/card/UserCard.html', 'src/app/card/UserCard.css'],
      [
        { from: 'src/app/card/UserCard.html', to: 'src/app/card/user-card.html' },
        { from: 'src/app/card/UserCard.css', to: 'src/app/card/user-card.css' },
      ],
      { dryRun: false }
    );
    const component = fs.readFileSync(path.join(dir, 'src/app/card/user-card.ts'), 'utf-8');
    expect(component).toContain("templateUrl: './user-card.html'");
    expect(component).toContain("styleUrls: ['./user-card.css']");
    expect(fs.existsSync(path.join(dir, 'src/app/card/user-card.html'))).toBe(true);
    expect(result.manualCheckNeeded).toEqual([]);
  });
});
