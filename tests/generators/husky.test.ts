import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  commitTestScript,
  generateHuskyConfig,
  hookPlan,
  lintStagedConfig,
  needsLintStaged,
} from '../../src/generators/husky.js';
import type { GeneratorOptions, HuskySettings } from '../../src/generators/types.js';

const tmpDirs: string[] = [];
function project(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-husky-'));
  tmpDirs.push(dir);
  const all = { 'package.json': JSON.stringify({ name: 'x', scripts: { build: 'vite build' } }), ...files };
  for (const [file, content] of Object.entries(all)) fs.outputFileSync(path.join(dir, file), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const settings = (overrides: Partial<HuskySettings> = {}): HuskySettings => ({
  enablePreCommit: false,
  enablePrePush: false,
  runFormatOnCommit: false,
  runTestsOnCommit: false,
  runBuildOnPush: false,
  testRunner: null,
  ...overrides,
});

function makeOptions(
  overrides: Partial<GeneratorOptions> & { husky?: Partial<HuskySettings> } = {}
): GeneratorOptions {
  return {
    enabledTools: overrides.enabledTools ?? [],
    detectedTools: overrides.detectedTools ?? [],
    packageManager: overrides.packageManager ?? 'npm',
    projectDir: overrides.projectDir ?? project(),
    settings: { husky: settings(overrides.husky), ...overrides.settings },
  };
}

const file = (files: [string, string][], name: string) => files.find(([f]) => f === name)?.[1];

describe('generateHuskyConfig', () => {
  describe('pre-commit', () => {
    it.each([
      ['npm', 'npx --no -- lint-staged --concurrent false'],
      ['pnpm', 'pnpm exec lint-staged --concurrent false'],
      ['yarn', 'yarn lint-staged --concurrent false'],
      ['bun', 'bun x --no-install lint-staged --concurrent false'],
    ])('runs the installed lint-staged with %s', async (pm, command) => {
      const files = await generateHuskyConfig(
        makeOptions({ packageManager: pm, enabledTools: ['eslint', 'husky'], husky: { enablePreCommit: true } })
      );
      expect(file(files, '.husky/pre-commit')).toBe(`${command}\n`);
    });

    it('never calls a script with a bare package-manager verb (npm rejects `npm lint`)', async () => {
      const files = await generateHuskyConfig(
        makeOptions({
          packageManager: 'npm',
          enabledTools: ['eslint', 'prettier', 'husky'],
          husky: { enablePreCommit: true, runFormatOnCommit: true, runTestsOnCommit: true, testRunner: 'vitest' },
        })
      );
      const hook = file(files, '.husky/pre-commit')!;
      expect(hook).not.toMatch(/^npm (lint|test|build|format)/m);
      expect(hook).toContain('npm run test:run');
    });

    it('writes a lint-staged config that lints and formats only staged files', async () => {
      const files = await generateHuskyConfig(
        makeOptions({ enabledTools: ['eslint', 'prettier'], husky: { enablePreCommit: true, runFormatOnCommit: true } })
      );
      const config = JSON.parse(file(files, '.lintstagedrc.json')!);
      const [lintGlob] = Object.keys(config);
      expect(lintGlob).toMatch(/^\*\.\{.*ts.*\}$/);
      expect(config[lintGlob]).toBe('eslint --fix');
      expect(config['*']).toBe('prettier --write --ignore-unknown');
    });

    it.each(['.lintstagedrc.mts', 'lint-staged.config.cts', '.lintstagedrc.ts'])('keeps an existing %s', async (name) => {
      const dir = project({ [name]: 'export default {}' });
      const files = await generateHuskyConfig(
        makeOptions({ projectDir: dir, enabledTools: ['eslint'], husky: { enablePreCommit: true } })
      );
      expect(file(files, '.lintstagedrc.json')).toBeUndefined();
    });

    it('keeps an existing lint-staged config', async () => {
      const dir = project({ '.lintstagedrc.json': '{"*.ts":"tsc"}' });
      const files = await generateHuskyConfig(
        makeOptions({ projectDir: dir, enabledTools: ['eslint'], husky: { enablePreCommit: true } })
      );
      expect(file(files, '.lintstagedrc.json')).toBeUndefined();
      expect(file(files, '.husky/pre-commit')).toContain('lint-staged');
    });

    it('lints when ESLint is already installed even if not selected now', async () => {
      const dir = project({ 'package.json': JSON.stringify({ devDependencies: { eslint: '^9' } }) });
      const files = await generateHuskyConfig(makeOptions({ projectDir: dir, husky: { enablePreCommit: true } }));
      expect(file(files, '.husky/pre-commit')).toContain('lint-staged');
    });

    it('skips the hook instead of writing one that fails when there is nothing to run', async () => {
      const files = await generateHuskyConfig(makeOptions({ husky: { enablePreCommit: true } }));
      expect(file(files, '.husky/pre-commit')).toBeUndefined();
      expect(file(files, '.lintstagedrc.json')).toBeUndefined();
    });

    it('runs tests once, without a watcher', async () => {
      const files = await generateHuskyConfig(
        makeOptions({ packageManager: 'pnpm', husky: { enablePreCommit: true, runTestsOnCommit: true, testRunner: 'jest' } })
      );
      expect(file(files, '.husky/pre-commit')).toBe('pnpm run test\n');
    });

    it('omits pre-commit hook when enablePreCommit is false', async () => {
      const files = await generateHuskyConfig(makeOptions({ enabledTools: ['eslint'] }));
      expect(file(files, '.husky/pre-commit')).toBeUndefined();
    });
  });

  describe('pre-push', () => {
    it('runs the build script through the package manager', async () => {
      const files = await generateHuskyConfig(
        makeOptions({ packageManager: 'yarn', husky: { enablePrePush: true, runBuildOnPush: true } })
      );
      expect(file(files, '.husky/pre-push')).toBe('yarn build\n');
    });

    it('skips the hook when there is no build script', async () => {
      const dir = project({ 'package.json': '{"name":"x"}' });
      const files = await generateHuskyConfig(
        makeOptions({ projectDir: dir, husky: { enablePrePush: true, runBuildOnPush: true } })
      );
      expect(file(files, '.husky/pre-push')).toBeUndefined();
    });

    it('omits pre-push when runBuildOnPush is false', async () => {
      const files = await generateHuskyConfig(makeOptions({ husky: { enablePrePush: true } }));
      expect(file(files, '.husky/pre-push')).toBeUndefined();
    });
  });

  describe('commit-msg', () => {
    it.each([
      ['npm', 'npx --no -- commitlint --edit "$1"'],
      ['pnpm', 'pnpm exec commitlint --edit "$1"'],
      ['yarn', 'yarn commitlint --edit "$1"'],
      ['bun', 'bun x --no-install commitlint --edit "$1"'],
    ])('runs the installed commitlint with %s (never pnpx, which downloads it)', async (pm, command) => {
      const files = await generateHuskyConfig(makeOptions({ packageManager: pm, enabledTools: ['commitlint'] }));
      expect(file(files, '.husky/commit-msg')).toBe(`${command}\n`);
    });

    it('does NOT add commit-msg when commitlint is NOT in enabledTools (C-3 regression)', async () => {
      const files = await generateHuskyConfig(makeOptions({ enabledTools: ['eslint'] }));
      expect(file(files, '.husky/commit-msg')).toBeUndefined();
    });
  });

  it('returns empty array when no hooks are configured', async () => {
    expect(await generateHuskyConfig(makeOptions())).toEqual([]);
  });
});

describe('hook helpers', () => {
  it('formats only when Prettier is selected or installed', () => {
    expect(hookPlan(settings({ runFormatOnCommit: true }), [], {}).format).toBe(false);
    expect(hookPlan(settings({ runFormatOnCommit: true }), [], { prettier: '^3' }).format).toBe(true);
  });

  it('needs lint-staged only for a pre-commit hook that lints or formats', () => {
    expect(needsLintStaged(null, ['eslint'], {})).toBe(false);
    expect(needsLintStaged(settings({ enablePreCommit: true }), [], {})).toBe(false);
    expect(needsLintStaged(settings({ enablePreCommit: true }), ['eslint'], {})).toBe(true);
  });

  it('builds a lint glob from the framework extensions', () => {
    expect(lintStagedConfig({ lint: true, format: false }, ['.ts', '.vue'])).toEqual({
      '*.{ts,vue,js,mjs,cjs,mts,cts}': 'eslint --fix',
    });
  });

  it('uses the single-run test script, and none for Cypress', () => {
    expect(commitTestScript(settings({ runTestsOnCommit: true, testRunner: 'vitest' }), 'generic')).toBe('test:run');
    expect(commitTestScript(settings({ runTestsOnCommit: true, testRunner: 'vitest' }), 'angular')).toBe('test:run');
    expect(commitTestScript(settings({ runTestsOnCommit: true, testRunner: 'cypress' }), 'generic')).toBeNull();
    expect(commitTestScript(settings({ runTestsOnCommit: true, testRunner: 'jest' }), 'generic')).toBe('test');
    // The project's own single-run script wins.
    expect(commitTestScript(settings({ runTestsOnCommit: true, testRunner: 'jest' }), 'generic', { 'test:run': 'jest --ci' })).toBe('test:run');
  });
});

describe('lintStagedConfig', () => {
  it('leaves stylesheets out of the ESLint glob', () => {
    const [glob] = Object.keys(lintStagedConfig({ lint: true, format: false }, ['.tsx', '.css', '.scss']));
    expect(glob).toContain('tsx');
    expect(glob).not.toMatch(/css/);
  });
});
