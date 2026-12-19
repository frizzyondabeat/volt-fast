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

async function repo(files: Record<string, string> = { 'src/Card.tsx': 'export {}\n' }): Promise<{ dir: string; git: (...args: string[]) => Promise<string> }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-git-'));
  dirs.push(dir);
  const git = async (...args: string[]) => (await execa('git', args, { cwd: dir })).stdout;
  await git('init', '-q');
  await git('config', 'user.email', 't@example.com');
  await git('config', 'user.name', 't');
  // Behave like macOS/Windows on any OS running the tests.
  await git('config', 'core.ignorecase', 'true');
  for (const [file, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, file), content);
  await git('add', '-A');
  await git('commit', '-qm', 'init');
  return { dir, git };
}

/** What a case-insensitive filesystem leaves after a case-only rename. */
function caseRename(dir: string, from: string, to: string): void {
  fs.moveSync(path.join(dir, from), path.join(dir, `${to}.tmp`));
  fs.moveSync(path.join(dir, `${to}.tmp`), path.join(dir, to));
}

describe('recordCaseOnlyRenamesInGit', () => {
  it('makes git track the new casing of a renamed file', async () => {
    const { dir, git } = await repo();
    caseRename(dir, 'src/Card.tsx', 'src/card.tsx');

    expect(await recordCaseOnlyRenamesInGit(dir, [{ from: 'src/Card.tsx', to: 'src/card.tsx' }])).toEqual([]);

    expect((await git('ls-files')).split('\n')).toEqual(['src/card.tsx']);
  });

  it('keeps staged and unstaged edits as they were, like git mv', async () => {
    const { dir, git } = await repo();
    fs.writeFileSync(path.join(dir, 'src/Card.tsx'), 'export const staged = 1;\n');
    await git('add', 'src/Card.tsx');
    fs.writeFileSync(path.join(dir, 'src/Card.tsx'), 'export const unstaged = 2;\n');
    caseRename(dir, 'src/Card.tsx', 'src/card.tsx');

    await recordCaseOnlyRenamesInGit(dir, [{ from: 'src/Card.tsx', to: 'src/card.tsx' }]);

    expect(await git('show', ':src/card.tsx')).toBe('export const staged = 1;');
    expect(await git('diff', '--name-only')).toBe('src/card.tsx');
  });

  it('treats paths literally: brackets are not a glob', async () => {
    const { dir, git } = await repo({ 'src/[id]/Card.tsx': 'a\n', 'src/i/Card.tsx': 'b\n' });
    caseRename(dir, 'src/[id]/Card.tsx', 'src/[id]/card.tsx');

    await recordCaseOnlyRenamesInGit(dir, [{ from: 'src/[id]/Card.tsx', to: 'src/[id]/card.tsx' }]);

    expect((await git('ls-files')).split('\n').sort()).toEqual(['src/[id]/card.tsx', 'src/i/Card.tsx']);
    expect(await git('status', '--porcelain', '--', 'src/i')).toBe('');
  });

  it('records the rename even when the new name matches an exclude rule', async () => {
    const { dir, git } = await repo();
    fs.appendFileSync(path.join(dir, '.git/info/exclude'), 'card.tsx\n');
    caseRename(dir, 'src/Card.tsx', 'src/card.tsx');

    expect(await recordCaseOnlyRenamesInGit(dir, [{ from: 'src/Card.tsx', to: 'src/card.tsx' }])).toEqual([]);
    expect(await git('ls-files')).toBe('src/card.tsx');
  });

  it('works when the project is a folder inside the repo', async () => {
    const { dir, git } = await repo({ 'apps/web/src/Card.tsx': 'x\n' });
    caseRename(dir, 'apps/web/src/Card.tsx', 'apps/web/src/card.tsx');

    await recordCaseOnlyRenamesInGit(path.join(dir, 'apps/web'), [{ from: 'src/Card.tsx', to: 'src/card.tsx' }]);

    expect(await git('ls-files')).toBe('apps/web/src/card.tsx');
  });

  it('does nothing outside a git repo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-nogit-'));
    dirs.push(dir);
    expect(await recordCaseOnlyRenamesInGit(dir, [{ from: 'A.ts', to: 'a.ts' }])).toEqual([]);
  });
});

describe('hasUncommittedChanges', () => {
  it('is false for a clean repo, true after a change, null outside git', async () => {
    const { dir } = await repo();
    expect(await hasUncommittedChanges(dir)).toBe(false);
    fs.outputFileSync(path.join(dir, 'new.ts'), '');
    expect(await hasUncommittedChanges(dir)).toBe(true);
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-nogit-'));
    dirs.push(plain);
    // Keep git from finding a repo above the temp folder (TMPDIR inside one).
    const ceiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = path.dirname(plain);
    try {
      expect(await hasUncommittedChanges(plain)).toBeNull();
    } finally {
      if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    }
  });
});

describe('hasUncommittedChanges with untracked files hidden', () => {
  it('still sees an untracked file when status.showUntrackedFiles=no', async () => {
    const { dir, git } = await repo();
    await git('config', 'status.showUntrackedFiles', 'no');
    fs.outputFileSync(path.join(dir, 'src/MyCard.ts'), '');
    expect(await hasUncommittedChanges(dir)).toBe(true);
  });
});

