import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildFixFilenamesReport,
  buildSetupCheckReport,
  buildTestCheckReport,
  packageName,
  scanAssetsWithReport,
} from '../../src/commands/check-reports.js';

const tmpDirs: string[] = [];
function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-check-'));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.outputFileSync(path.join(dir, file), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isFile()) out[entry] = fs.readFileSync(full, 'utf-8');
  }
  return out;
}

describe('packageName', () => {
  it.each([
    ['eslint@^9', 'eslint'],
    ['@commitlint/cli', '@commitlint/cli'],
    ['eslint-plugin-react@^7.37', 'eslint-plugin-react'],
    ['@scope/pkg@1.2.3', '@scope/pkg'],
  ])('%s -> %s', (spec, name) => {
    expect(packageName(spec)).toBe(name);
  });
});

describe('buildSetupCheckReport', () => {
  it('reports missing deps, missing files and filename violations without writing', async () => {
    const dir = project({
      'package.json': JSON.stringify({ name: 'x', devDependencies: { prettier: '^3.0.0' } }),
      'src/MyThing.ts': 'export {}',
    });
    const before = snapshot(dir);

    const report = await buildSetupCheckReport({
      projectDir: dir,
      tools: ['prettier', 'husky', 'commitlint'],
      detected: [],
      settings: {
        husky: {
          enablePreCommit: true,
          enablePrePush: false,
          runFormatOnCommit: true,
          runTestsOnCommit: false,
          runBuildOnPush: false,
          testRunner: null,
        },
        filenameConvention: 'KEBAB_CASE',
      },
      packageManager: 'pnpm',
    });

    expect(snapshot(dir)).toEqual(before);
    expect(report.exitCode).toBe(1);
    expect(report.summary.missingDependencies).toEqual([
      '@trivago/prettier-plugin-sort-imports',
      'husky',
      '@commitlint/cli',
      '@commitlint/config-conventional',
      'lint-staged',
    ]);
    const missingFiles = report.issues
      .filter((i) => i.code === 'SETUP_FILE_MISSING')
      .map((i) => i.file);
    expect(missingFiles).toEqual(
      expect.arrayContaining(['prettier.config.mjs', 'commitlint.config.mjs', '.husky/pre-commit', '.lintstagedrc.json'])
    );
    expect(report.issues.map((i) => i.code)).toContain('SETUP_FILENAME_VIOLATION');
  });

  it('passes when everything setup would add is already there', async () => {
    const dir = project({
      'package.json': JSON.stringify({
        name: 'x',
        devDependencies: { husky: '^9.0.0', eslint: '^9.0.0', 'lint-staged': '^16.0.0' },
      }),
      '.husky/pre-commit': 'pnpm exec lint-staged --concurrent false\n',
      '.lintstagedrc.json': '{"*.ts":"eslint --fix"}',
    });

    const report = await buildSetupCheckReport({
      projectDir: dir,
      tools: ['husky'],
      detected: [],
      settings: {
        husky: {
          enablePreCommit: true,
          enablePrePush: false,
          runFormatOnCommit: false,
          runTestsOnCommit: false,
          runBuildOnPush: false,
          testRunner: null,
        },
      },
      packageManager: 'pnpm',
    });

    expect(report.issues).toEqual([]);
    expect(report.exitCode).toBe(0);
    expect(report.summary.files).toEqual([{ path: '.husky/pre-commit', status: 'up-to-date' }]);
  });

  it('treats a customized config as info, not an issue', async () => {
    const dir = project({
      'package.json': JSON.stringify({
        name: 'x',
        devDependencies: { husky: '^9.0.0', eslint: '^9.0.0', 'lint-staged': '^16.0.0' },
      }),
      '.husky/pre-commit': 'pnpm exec lint-staged --concurrent false\npnpm typecheck\n',
      '.lintstagedrc.json': '{"*.ts":"eslint --fix"}',
    });

    const report = await buildSetupCheckReport({
      projectDir: dir,
      tools: ['husky'],
      detected: [],
      settings: {
        husky: {
          enablePreCommit: true,
          enablePrePush: false,
          runFormatOnCommit: false,
          runTestsOnCommit: false,
          runBuildOnPush: false,
          testRunner: null,
        },
      },
      packageManager: 'pnpm',
    });

    expect(report.issues.map((i) => [i.code, i.severity])).toEqual([['SETUP_FILE_DIFFERS', 'info']]);
    expect(report.exitCode).toBe(0);
  });
});

describe('buildSetupCheckReport ESLint major', () => {
  it('reports an Astro project still on ESLint 9, which setup would upgrade to 10', async () => {
    const dir = project({
      'package.json': JSON.stringify({
        name: 'x',
        dependencies: { astro: '^5.0.0' },
        devDependencies: { eslint: '^9.39.0', '@eslint/js': '^9.39.0', 'eslint-plugin-astro': '^3.2.0', 'eslint-plugin-check-file': '^3.3.0' },
      }),
    });
    const report = await buildSetupCheckReport({
      projectDir: dir,
      tools: ['eslint'],
      detected: ['astro'],
      settings: { filenameConvention: 'KEBAB_CASE' },
      packageManager: 'npm',
    });
    const wrong = report.issues.filter((i) => i.code === 'SETUP_DEPENDENCY_WRONG_MAJOR');
    expect(wrong.map((i) => i.message)).toEqual([
      'eslint 9 is installed; setup needs eslint 10.',
      '@eslint/js 9 is installed; setup needs @eslint/js 10.',
    ]);
    expect(wrong[0].fix).toBe('npm add -D eslint@^10');
  });
});

describe('buildFixFilenamesReport', () => {
  it('lists each violation and conflict without renaming anything', async () => {
    const dir = project({
      'src/MyButton.tsx': 'export {}',
      // Both become my-card.tsx (not a case-only pair, so it holds on
      // case-insensitive filesystems too).
      'src/MyCard.tsx': 'export {}',
      'src/my_card.tsx': 'export {}',
      'src/ok-file.ts': 'export {}',
    });
    const before = snapshot(dir);

    const report = await buildFixFilenamesReport(dir, 'KEBAB_CASE');

    expect(snapshot(dir)).toEqual(before);
    expect(report.issues.map((i) => [i.code, i.file])).toEqual([
      ['FILENAME_CONFLICT', 'src/MyCard.tsx'],
      ['FILENAME_CONVENTION_VIOLATION', 'src/MyButton.tsx'],
    ]);
    expect(report.exitCode).toBe(1);
  });

  it('exits 0 when every file conforms', async () => {
    const report = await buildFixFilenamesReport(project({ 'src/a-b.ts': '' }), 'KEBAB_CASE');
    expect(report.exitCode).toBe(0);
  });
});

describe('scanAssetsWithReport', () => {
  it('reports unused assets as issues and dynamic ones as info', async () => {
    const dir = project({
      'public/used.png': 'x',
      'public/orphan.png': 'x',
      'public/avatars/a.png': 'x',
      'src/app.ts': 'const u = "/used.png"; export const f = (id: string) => `/avatars/${id}.png`;',
    });

    const { report, plan } = await scanAssetsWithReport(dir);

    expect(plan.unused).toEqual(['public/orphan.png']);
    expect(report.issues.map((i) => [i.code, i.severity, i.file])).toEqual([
      ['ASSET_UNUSED', 'warn', 'public/orphan.png'],
      ['ASSET_DYNAMIC', 'info', 'public/avatars/a.png'],
    ]);
    expect(report.exitCode).toBe(1);
    expect(fs.existsSync(path.join(dir, 'public/orphan.png'))).toBe(true);
  });

  it('returns a clean report when no asset directory exists', async () => {
    const { report, assetDirs } = await scanAssetsWithReport(project({ 'src/a.ts': '' }));
    expect(assetDirs).toEqual([]);
    expect(report.exitCode).toBe(0);
  });
});

describe('buildTestCheckReport', () => {
  it('fails when no test runner is configured', async () => {
    const report = await buildTestCheckReport(project({ 'package.json': '{"name":"x"}' }));
    expect(report.issues.map((i) => i.code)).toEqual(['TEST_NOT_CONFIGURED']);
    expect(report.exitCode).toBe(1);
  });

  it('passes with a runner and test script', async () => {
    const report = await buildTestCheckReport(
      project({
        'package.json': JSON.stringify({ scripts: { test: 'vitest' }, devDependencies: { vitest: '^3' } }),
      })
    );
    expect(report.exitCode).toBe(0);
  });
});
