/**
 * End-to-end contract for the compiled CLI: runs it as a child process with
 * stdin closed (non-TTY, like CI) and asserts exit codes, that nothing ever
 * waits on a prompt, and that --json writes only JSON to stdout.
 */
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI_TEST_OUT_DIR } from '../setup/build-cli.js';

const CLI = path.join(CLI_TEST_OUT_DIR, 'cli.js');
const tmpDirs: string[] = [];

function project(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-e2e-'));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.outputFileSync(path.join(dir, file), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

function run(args: string[], cwd: string) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  if (result.error) throw result.error; // includes a timeout, i.e. a hang
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const fixture = () =>
  project({
    'package.json': JSON.stringify({ name: 'fx' }),
    'src/MyButton.tsx': 'export const B = () => <img src="/logo.png" />;',
    'public/logo.png': 'x',
    'public/orphan.png': 'x',
  });

describe('invalid usage exits 2 before touching anything', () => {
  it.each([
    [['setup', '--yes', '--tools', 'eslint,bogus'], /Unknown value\(s\) for --tools: bogus/],
    [['setup', '--yes', '--tools', 'eslint,eslint'], /more than once/],
    [['setup', '--check', '--dry-run'], /drop --dry-run/],
    [['fix-filenames', '--yes', '--convention', 'weird'], /Valid values: kebab-case/],
    [['fix-filenames', '--check', '--include', '*.ts'], /Invalid extension/],
    [['scan-assets', '--check', '--dir', '../elsewhere'], /Invalid directory/],
    [['scan-assets', '--json', '--fix'], /--json is read-only/],
    [['test', '--yes', '--runner', 'mocha'], /Valid values: vitest, jest, cypress/],
    [['doctor', '--no-such-flag'], /unknown option/],
    [['setup', 'does-not-exist', '--yes'], /does not exist/],
  ])('%j', (args, message) => {
    const dir = fixture();
    const before = fs.readdirSync(dir, { recursive: true }).sort();
    const { code, stdout, stderr } = run(args, dir);
    expect(code).toBe(2);
    expect(stdout + stderr).toMatch(message);
    expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });
});

describe('framework and toolchain guards', () => {
  it('refuses ESLint on TypeScript 7 before installing anything, and --check reports it', () => {
    const dir = project({
      'package.json': JSON.stringify({ name: 'ts7', devDependencies: { typescript: '~7.0.2', vite: '^8' } }),
      'vite.config.ts': 'export default { plugins: [] }',
    });
    const before = fs.readdirSync(dir, { recursive: true }).sort();
    const setup = run(['setup', '--yes', '--tools', 'eslint'], dir);
    expect(setup.code).toBe(2);
    expect(setup.stderr).toMatch(/TypeScript 7.*typescript-eslint/);
    expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(before);

    const check = run(['setup', '--json', '--tools', 'eslint'], dir);
    expect(check.code).toBe(1);
    expect(JSON.parse(check.stdout).issues.map((f: { code: string }) => f.code)).toContain(
      'SETUP_ESLINT_TS_UNSUPPORTED'
    );
  });
});

describe('non-interactive behavior', () => {
  it('fails fast instead of prompting when stdin is not a TTY and --yes is missing', () => {
    const dir = fixture();
    const { code, stderr } = run(['fix-filenames', '.'], dir);
    expect(code).toBe(2);
    expect(stderr).toMatch(/not an interactive terminal/);
  });

  it('defaults to the current directory under --yes', () => {
    const dir = fixture();
    const { code } = run(['fix-filenames', '--yes', '--dry-run'], dir);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(dir, 'src/MyButton.tsx'))).toBe(true);
  });

  it('runs setup --yes --dry-run without prompting', () => {
    const { code } = run(['setup', '--yes', '--dry-run'], fixture());
    expect(code).toBe(0);
  });

  it('runs test --yes --dry-run without prompting', () => {
    const { code } = run(['test', '--yes', '--dry-run'], fixture());
    expect(code).toBe(0);
  });

  it('applies fix-filenames --yes and scan-assets --fix --yes', () => {
    const dir = fixture();
    expect(run(['fix-filenames', '--yes'], dir).code).toBe(0);
    expect(fs.existsSync(path.join(dir, 'src/my-button.tsx'))).toBe(true);
    expect(run(['scan-assets', '--fix', '--yes'], dir).code).toBe(0);
    expect(fs.existsSync(path.join(dir, 'public/orphan.png'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'public/logo.png'))).toBe(true);
  });
});

describe('custom React hooks prompt', () => {
  // Without --yes and without a terminal, any prompt fails with exit 2 and
  // names itself. With the directory and tools given, the hooks question is
  // the only prompt left, so a clean dry run proves it was skipped.
  const args = ['setup', '.', '--tools', 'prettier', '--dry-run'];

  it.each([
    ['Vue', { dependencies: { vue: '^3' }, devDependencies: { vite: '^7' } }],
    ['SvelteKit', { devDependencies: { '@sveltejs/kit': '^2', svelte: '^5' } }],
    ['a project with no UI framework', {}],
  ])('is skipped in %s', (_name, pkg) => {
    const dir = project({ 'package.json': JSON.stringify({ name: 'x', ...pkg }) });
    const { code, stderr } = run(args, dir);
    expect(stderr).not.toMatch(/Cannot prompt/);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(dir, 'hooks'))).toBe(false);
  });

  it('is still asked in a React project', () => {
    const dir = project({
      'package.json': JSON.stringify({
        name: 'x',
        dependencies: { react: '^19', 'react-dom': '^19' },
        devDependencies: { vite: '^7' },
      }),
    });
    const { code, stderr } = run(args, dir);
    expect(code).toBe(2);
    expect(stderr).toMatch(/Cannot prompt \("Do you want to include custom React hooks\?"\)/);
  });
});

describe('--check exit codes', () => {
  it('exits 1 when issues are found and 0 once they are fixed', () => {
    const dir = fixture();
    expect(run(['fix-filenames', '--check'], dir).code).toBe(1);
    expect(run(['scan-assets', '--check'], dir).code).toBe(1);

    fs.moveSync(path.join(dir, 'src/MyButton.tsx'), path.join(dir, 'src/my-button.tsx'));
    fs.removeSync(path.join(dir, 'public/orphan.png'));

    expect(run(['fix-filenames', '--check'], dir).code).toBe(0);
    expect(run(['scan-assets', '--check'], dir).code).toBe(0);
  });

  it('never writes in --check mode', () => {
    const dir = fixture();
    const before = fs.readdirSync(dir, { recursive: true }).sort();
    run(['setup', '--check'], dir);
    run(['fix-filenames', '--check'], dir);
    run(['scan-assets', '--check'], dir);
    run(['test', '--check'], dir);
    run(['doctor'], dir);
    expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });
});

describe('--json output', () => {
  it.each([
    [['doctor', '--json']],
    [['scan-assets', '--json']],
    [['fix-filenames', '--json']],
    [['setup', '--json']],
    [['test', '--json']],
  ])('%j prints only the JSON report on stdout', (args) => {
    const { code, stdout } = run(args, fixture());
    const report = JSON.parse(stdout);
    expect(report).toMatchObject({ schemaVersion: 1, command: args[0] });
    expect(Array.isArray(report.issues)).toBe(true);
    expect(code).toBe(report.exitCode);
    expect(stdout).not.toMatch(/\u001b\[/);
  });

  it('reports the unused asset in scan-assets --json', () => {
    const { stdout } = run(['scan-assets', '--json'], fixture());
    expect(JSON.parse(stdout).summary.unused).toEqual(['public/orphan.png']);
  });
});
