import type { FrameworkAdapter } from '../frameworks/index.js';
import { sourceExtensionsFor } from '../frameworks/index.js';
import type { FilenameConvention } from '../generators/types.js';
import { detectProject } from '../utils/detect-project.js';
import { computeRenamePlan, type RenamePlan } from '../utils/rename-plan.js';
import { walkSourceFiles } from '../utils/walk-source-files.js';

export type FilenameScan = { files: string[]; plan: RenamePlan; framework: FrameworkAdapter };

/** Walks the project's source files and plans the renames `convention`
 * needs. Uses the project's framework for the default extensions (adding
 * `.vue`, `.svelte`, ... where relevant) and to leave its special files
 * (routes, layouts, ...) alone. `extensions` overrides the defaults. */
export async function scanFilenames(
  projectDir: string,
  convention: FilenameConvention,
  options: { extensions?: string[]; framework?: FrameworkAdapter } = {}
): Promise<FilenameScan> {
  const framework = options.framework ?? (await detectProject(projectDir)).framework;
  const files = await walkSourceFiles(projectDir, options.extensions ?? sourceExtensionsFor(framework));
  const plan = computeRenamePlan(files, convention, framework.isProtectedFile);
  return { files, plan, framework };
}
