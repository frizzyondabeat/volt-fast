import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { deleteAssets, snapshotAssets } from '../../src/utils/asset-scan.js';
import {
  isWithin,
  resolveInsideProject,
  unsafeRelativePathReason,
} from '../../src/utils/path-safety.js';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-path-safety-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

describe('unsafeRelativePathReason', () => {
  it('accepts a plain relative path', () => {
    expect(unsafeRelativePathReason('public/logo.png')).toBeNull();
  });

  it.each([
    ['', 'empty path'],
    ['/etc/passwd', 'absolute path'],
    ['C:\\Windows\\x', 'absolute path'],
    ['../secret.png', 'path traversal ("..")'],
    ['public/../../secret.png', 'path traversal ("..")'],
    ['public\\..\\..\\x', 'path traversal ("..")'],
  ])('rejects %j', (input, reason) => {
    expect(unsafeRelativePathReason(input)).toBe(reason);
  });
});

describe('isWithin', () => {
  it('handles prefix look-alikes', () => {
    expect(isWithin('/a/project', '/a/project/x')).toBe(true);
    expect(isWithin('/a/project', '/a/project-other/x')).toBe(false);
  });
});

describe('resolveInsideProject', () => {
  it('rejects the project root itself', async () => {
    const dir = makeTmpDir();
    await expect(resolveInsideProject(dir, '.')).rejects.toThrow(/outside the project/);
  });

  it('rejects a path whose parent is a symlink leading outside the project', async () => {
    const project = makeTmpDir();
    const outside = makeTmpDir();
    fs.outputFileSync(path.join(outside, 'victim.png'), 'x');
    fs.ensureDirSync(path.join(project, 'public'));
    fs.symlinkSync(outside, path.join(project, 'public', 'linked'), 'dir');

    await expect(resolveInsideProject(project, 'public/linked/victim.png')).rejects.toThrow(
      /symlinked directory/
    );
  });
});

describe('deleteAssets safety', () => {
  it('deletes regular files inside the project', async () => {
    const dir = makeTmpDir();
    fs.outputFileSync(path.join(dir, 'public/old.png'), 'x');

    const result = await deleteAssets(dir, ['public/old.png']);

    expect(result.deleted).toEqual(['public/old.png']);
    expect(fs.existsSync(path.join(dir, 'public/old.png'))).toBe(false);
  });

  it('never deletes outside the project via traversal or absolute paths', async () => {
    const project = makeTmpDir();
    const outside = makeTmpDir();
    const victim = path.join(outside, 'victim.png');
    fs.outputFileSync(victim, 'x');
    const traversal = path.relative(project, victim);

    const result = await deleteAssets(project, [traversal, victim]);

    expect(result.deleted).toEqual([]);
    expect(result.rejected.map((r) => r.path)).toEqual([traversal, victim]);
    expect(fs.existsSync(victim)).toBe(true);
  });

  it('never deletes through a symlinked directory that points outside', async () => {
    const project = makeTmpDir();
    const outside = makeTmpDir();
    fs.outputFileSync(path.join(outside, 'victim.png'), 'x');
    fs.ensureDirSync(path.join(project, 'public'));
    fs.symlinkSync(outside, path.join(project, 'public', 'linked'), 'dir');

    const result = await deleteAssets(project, ['public/linked/victim.png']);

    expect(result.rejected).toHaveLength(1);
    expect(fs.existsSync(path.join(outside, 'victim.png'))).toBe(true);
  });

  it('refuses to delete a symlink and leaves its target alone', async () => {
    const project = makeTmpDir();
    const outside = makeTmpDir();
    fs.outputFileSync(path.join(outside, 'target.png'), 'x');
    fs.ensureDirSync(path.join(project, 'public'));
    fs.symlinkSync(path.join(outside, 'target.png'), path.join(project, 'public', 'link.png'));

    const result = await deleteAssets(project, ['public/link.png']);

    expect(result.rejected).toEqual([{ path: 'public/link.png', reason: 'is a symbolic link' }]);
    expect(fs.existsSync(path.join(outside, 'target.png'))).toBe(true);
    expect(fs.lstatSync(path.join(project, 'public', 'link.png')).isSymbolicLink()).toBe(true);
  });

  it('reports files that disappeared before deletion', async () => {
    const dir = makeTmpDir();
    fs.ensureDirSync(path.join(dir, 'public'));

    const result = await deleteAssets(dir, ['public/gone.png']);

    expect(result.missing).toEqual(['public/gone.png']);
    expect(result.deleted).toEqual([]);
  });

  it('keeps files that changed between planning and deletion', async () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'public/edited.png');
    fs.outputFileSync(file, 'x');
    const snapshots = await snapshotAssets(dir, ['public/edited.png']);
    fs.writeFileSync(file, 'now much bigger content');

    const result = await deleteAssets(dir, ['public/edited.png'], snapshots);

    expect(result.changed).toEqual(['public/edited.png']);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('refuses to delete a directory', async () => {
    const dir = makeTmpDir();
    fs.ensureDirSync(path.join(dir, 'public/folder.png'));

    const result = await deleteAssets(dir, ['public/folder.png']);

    expect(result.rejected[0]?.reason).toBe('is not a regular file');
    expect(fs.existsSync(path.join(dir, 'public/folder.png'))).toBe(true);
  });
});
