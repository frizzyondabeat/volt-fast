import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { scriptsReferencedByHook } from '../../src/diagnostics/checks.js';
import { runDoctor } from '../../src/diagnostics/doctor.js';
import { majorVersion } from '../../src/diagnostics/project-context.js';
import type { CommandReport } from '../../src/diagnostics/types.js';

const tmpDirs: string[] = [];
function project(files: Record<string, string | object>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-doctor-'));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.outputFileSync(
      path.join(dir, file),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2)
    );
  }
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const codes = (report: CommandReport): string[] => report.issues.map((i) => i.code);
const passCodes = (report: CommandReport): string[] => report.passed.map((p) => p.code);

/** A project with every check healthy. */
function healthyProject(): string {
  return project({
    'package.json': {
      name: 'ok',
      packageManager: 'pnpm@9.0.0',
      scripts: { build: 'vite build', lint: 'eslint .', test: 'vitest', prepare: 'husky' },
      devDependencies: {
        vite: '^6.0.0',
        typescript: '^5.0.0',
        eslint: '^9.0.0',
        prettier: '^3.0.0',
        tailwindcss: '^4.0.0',
        '@tailwindcss/vite': '^4.0.0',
        vitest: '^3.0.0',
        husky: '^9.0.0',
      },
    },
    'pnpm-lock.yaml': '',
    'vite.config.ts': 'export default {}',
    'tsconfig.json': '{ "compilerOptions": { "strict": true, }, // comment\n}',
    'eslint.config.mjs':
      "export default [{ rules: { 'check-file/filename-naming-convention': ['error', { '**/*': 'KEBAB_CASE' }] } }];",
    'prettier.config.mjs': 'export default {}',
    'vitest.config.ts': 'export default {}',
    '.husky/pre-commit': 'pnpm lint\npnpm test\n',
    'src/my-button.tsx': 'export const A = () => <img src="/logo.png" />;',
    'public/logo.png': 'x',
  });
}

describe('runDoctor ESLint major', () => {
  it('warns when an Astro project is on ESLint 9', async () => {
    const report = await runDoctor(project({
      'package.json': { name: 'x', dependencies: { astro: '^5' }, devDependencies: { eslint: '^9.39.0' } },
      'eslint.config.mjs': 'export default [];',
    }));
    expect(codes(report)).toContain('ESLINT_ASTRO_NEEDS_10');
    const ok = await runDoctor(project({
      'package.json': { name: 'x', dependencies: { astro: '^5' }, devDependencies: { eslint: '^10.0.0' } },
      'eslint.config.mjs': 'export default [];',
    }));
    expect(codes(ok)).not.toContain('ESLINT_ASTRO_NEEDS_10');
  });
});

describe('runDoctor', () => {
  it('reports no issues for a healthy project', async () => {
    const report = await runDoctor(healthyProject());

    expect(report.issues.filter((i) => i.severity !== 'info')).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.exitCode).toBe(0);
    expect(passCodes(report)).toEqual(
      expect.arrayContaining([
        'PKG_OK',
        'FRAMEWORK_DETECTED',
        'PM_DETECTED',
        'TS_CONFIG_OK',
        'ESLINT_OK',
        'PRETTIER_OK',
        'TAILWIND_OK',
        'TEST_OK',
        'HUSKY_OK',
        'FILENAME_OK',
        'ASSETS_OK',
      ])
    );
    expect(report.summary.filenameConvention).toBe('KEBAB_CASE');
  });

  it('fails with an error when package.json is missing', async () => {
    const report = await runDoctor(project({ 'README.md': '# hi' }));
    expect(codes(report)).toContain('PKG_MISSING');
    expect(report.exitCode).toBe(1);
  });

  it('flags malformed package.json and tsconfig.json as errors', async () => {
    const report = await runDoctor(project({ 'package.json': '{ nope', 'tsconfig.json': '{ "a": ' }));
    expect(report.issues.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(
      expect.arrayContaining(['PKG_INVALID', 'TS_CONFIG_INVALID'])
    );
  });

  it('flags configs whose tool is not installed', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x', scripts: { test: 'vitest' } },
        'eslint.config.mjs': 'export default []',
        '.prettierrc': '{}',
        'tailwind.config.js': 'module.exports = {}',
        'vitest.config.ts': 'export default {}',
        'tsconfig.json': '{}',
      })
    );
    expect(codes(report)).toEqual(
      expect.arrayContaining([
        'ESLINT_DEP_MISSING',
        'PRETTIER_DEP_MISSING',
        'TAILWIND_DEP_MISSING',
        'TEST_DEP_MISSING',
        'TS_DEP_MISSING',
      ])
    );
  });

  it('flags lockfile and packageManager inconsistencies', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x', packageManager: 'yarn@4.0.0' },
        'package-lock.json': '{}',
        'pnpm-lock.yaml': '',
      })
    );
    expect(codes(report)).toEqual(expect.arrayContaining(['PM_MULTIPLE_LOCKFILES', 'PM_MISMATCH']));
  });

  it('flags legacy ESLint config on ESLint 9 and multiple configs', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x', devDependencies: { eslint: '^9.2.0' } },
        '.eslintrc.json': '{}',
        '.eslintrc.js': 'module.exports = {}',
      })
    );
    expect(codes(report)).toEqual(
      expect.arrayContaining(['ESLINT_LEGACY_CONFIG', 'ESLINT_MULTIPLE_CONFIGS'])
    );
  });

  it('flags husky hooks that call missing scripts or uninstalled commitlint', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x', scripts: {}, devDependencies: { husky: '^9.0.0' } },
        '.husky/pre-commit': 'pnpm lint\nnpm run format:fix\n',
        '.husky/commit-msg': 'npx --no -- commitlint --edit $1\n',
      })
    );
    const missing = report.issues.filter((i) => i.code === 'HUSKY_HOOK_SCRIPT_MISSING');
    expect(missing.map((i) => i.message)).toEqual([
      '.husky/pre-commit runs "lint", which is not a package.json script.',
      '.husky/pre-commit runs "format:fix", which is not a package.json script.',
    ]);
    expect(codes(report)).toEqual(
      expect.arrayContaining(['HUSKY_PREPARE_MISSING', 'HUSKY_HOOK_DEP_MISSING'])
    );
  });

  it('flags a package declared in both dependencies and devDependencies', async () => {
    const report = await runDoctor(
      project({
        'package.json': {
          name: 'x',
          dependencies: { react: '^19.0.0' },
          devDependencies: { react: '^18.0.0' },
        },
      })
    );
    const dup = report.issues.find((i) => i.code === 'DEPS_DUPLICATE_DECLARATION');
    expect(dup?.message).toContain('(^19.0.0)');
  });

  it('flags declared packages missing from node_modules', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x', dependencies: { present: '1.0.0', absent: '1.0.0' } },
        'node_modules/present/package.json': '{}',
      })
    );
    expect(report.summary.notInstalled).toEqual(['absent']);
  });

  it('reports filename violations and unused assets', async () => {
    const report = await runDoctor(
      project({
        'package.json': { name: 'x' },
        'src/MyButton.tsx': 'export {}',
        'public/orphan.png': 'x',
      }),
      { convention: 'KEBAB_CASE' }
    );
    expect(codes(report)).toEqual(
      expect.arrayContaining(['FILENAME_CONVENTION_VIOLATION', 'ASSETS_UNUSED'])
    );
    expect(report.summary.unusedAssets).toEqual(['public/orphan.png']);
  });

  it('never modifies the project', async () => {
    const dir = project({
      'package.json': { name: 'x' },
      'src/MyButton.tsx': 'export {}',
      'public/orphan.png': 'x',
    });
    const before = fs.readdirSync(dir, { recursive: true }).sort();
    await runDoctor(dir, { convention: 'KEBAB_CASE' });
    expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });
});

describe('scriptsReferencedByHook', () => {
  it('extracts scripts from common package-manager invocations', () => {
    expect(
      scriptsReferencedByHook(
        '# comment\npnpm lint\nnpm run build\nyarn test\nbun run check:types\npnpm install\nnpx lint-staged\n'
      )
    ).toEqual(['lint', 'build', 'test', 'check:types']);
  });
});

describe('majorVersion', () => {
  it.each([
    ['^9.1.0', 9],
    ['~4', 4],
    ['>=18.0.0', 18],
    ['latest', null],
    ['workspace:*', null],
  ])('%s -> %s', (range, expected) => {
    expect(majorVersion(range)).toBe(expected);
  });
});

describe('package manager in a workspace package', () => {
  it('finds the workspace lockfile above the package instead of reporting none', async () => {
    const root = project({
      'pnpm-lock.yaml': '',
      'pnpm-workspace.yaml': 'packages: [apps/*]',
      'apps/web/package.json': { name: 'web' },
    });
    fs.mkdirSync(path.join(root, '.git'));
    const report = await runDoctor(path.join(root, 'apps/web'));
    expect(codes(report)).not.toContain('PM_NO_LOCKFILE');
    expect(report.passed.find((p) => p.code === 'PM_DETECTED')?.message).toMatch(/pnpm/);
  });

  it('checks the declared manager against the workspace lockfile, and reports it in the summary', async () => {
    const root = project({ 'pnpm-lock.yaml': '', 'apps/web/package.json': { name: 'web' }, 'apps/api/package.json': { name: 'api', packageManager: 'yarn@4.0.0' } });
    fs.mkdirSync(path.join(root, '.git'));
    const web = await runDoctor(path.join(root, 'apps/web'));
    expect(JSON.stringify(web.summary)).toContain('"packageManager":"pnpm"');
    const api = await runDoctor(path.join(root, 'apps/api'));
    expect(codes(api)).toContain('PM_MISMATCH');
    expect(passCodes(api)).not.toContain('PM_DETECTED');
  });

  it('stops at the repo root', async () => {
    const root = project({ 'package.json': { name: 'r' } });
    fs.mkdirSync(path.join(root, '.git'));
    expect(codes(await runDoctor(root))).toContain('PM_NO_LOCKFILE');
  });
});

