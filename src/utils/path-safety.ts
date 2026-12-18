import fs from 'fs-extra';
import path from 'path';

/** True when `child` is `parent` itself or lies beneath it. Both must be
 * absolute, already-resolved paths. */
export function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Pure check of a project-relative path as given (before touching disk).
 * Returns a reason string when the path is unsafe, otherwise null. */
export function unsafeRelativePathReason(relativePath: string): string | null {
  if (relativePath.trim() === '') return 'empty path';
  if (path.isAbsolute(relativePath) || /^[a-z]:[\\/]/i.test(relativePath)) {
    return 'absolute path';
  }
  if (relativePath.split(/[\\/]/).includes('..')) return 'path traversal ("..")';
  return null;
}

/** Resolves `relativePath` against `projectDir` and verifies, against the
 * real filesystem, that it stays inside the project: the path must be
 * relative, contain no `..`, and its parent directory's real path (following
 * symlinks) must remain under the project's real path. The final segment is
 * not followed, so a symlink inside the project resolves to the link itself,
 * never to its target. Throws on any violation. */
export async function resolveInsideProject(
  projectDir: string,
  relativePath: string
): Promise<string> {
  const reason = unsafeRelativePathReason(relativePath);
  if (reason) {
    throw new Error(`Refusing to touch "${relativePath}": ${reason}.`);
  }
  const realRoot = await fs.realpath(path.resolve(projectDir));
  const absolute = path.resolve(realRoot, relativePath);
  if (!isWithin(realRoot, absolute) || absolute === realRoot) {
    throw new Error(`Refusing to touch "${relativePath}": outside the project directory.`);
  }

  const parent = path.dirname(absolute);
  let realParent: string;
  try {
    realParent = await fs.realpath(parent);
  } catch {
    // Parent missing: nothing on disk to escape through.
    return absolute;
  }
  if (!isWithin(realRoot, realParent)) {
    throw new Error(
      `Refusing to touch "${relativePath}": a symlinked directory points outside the project.`
    );
  }
  return path.join(realParent, path.basename(absolute));
}
