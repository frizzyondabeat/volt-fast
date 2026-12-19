import { execa } from 'execa';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { hasUncommittedChanges, recordCaseOnlyRenamesInGit } from '../../src/utils/rename-project.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.removeSync(dir);
});

async function repo(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-git-'));
  dirs.push(dir);
  const git = (...args: string[]) => execa('git', args, { cwd: dir });
  await git('init', '-q');
  await git('config', 'user.email', 't@example.com');
  await git('config', 'user.name', 't');
  // Behave like macOS/Windows on any OS running the tests.
  await git('config', 'core.ignorecase', 'true');
  fs.outputFileSync(path.join(dir, 'src/Card.tsx'), 'export {}\n');
  await git('add', '-A');
  await git('commit', '-qm', 'init');
  return dir;
}

describe('recordCaseOnlyRenamesInGit', () => {
  it('makes git track the new casing of a renamed file', async () => {
    const dir = await repo();
    // What a case-insensitive filesystem leaves after the rename.
    fs.moveSync(path.join(dir, 'src/Card.tsx'), path.join(dir, 'src/tmp.tsx'));
    fs.moveSync(path.join(dir, 'src/tmp.tsx'), path.join(dir, 'src/card.tsx'));

    await recordCaseOnlyRenamesInGit(dir, [{ from: 'src/Card.tsx', to: 'src/card.tsx' }]);

    const { stdout } = await execa('git', ['ls-files'], { cwd: dir });
    expect(stdout.split('\n')).toEqual(['src/card.tsx']);
  });

  it('does nothing outside a git repo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-nogit-'));
    dirs.push(dir);
    await expect(recordCaseOnlyRenamesInGit(dir, [{ from: 'A.ts', to: 'a.ts' }])).resolves.toBeUndefined();
  });
});

describe('hasUncommittedChanges', () => {
  it('is false for a clean repo, true after a change, null outside git', async () => {
    const dir = await repo();
    expect(await hasUncommittedChanges(dir)).toBe(false);
    fs.outputFileSync(path.join(dir, 'new.ts'), '');
    expect(await hasUncommittedChanges(dir)).toBe(true);
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-nogit-'));
    dirs.push(plain);
    expect(await hasUncommittedChanges(plain)).toBeNull();
  });
});
