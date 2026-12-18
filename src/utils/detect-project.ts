import { detect as detectPM } from '@antfu/ni';
import { loadProjectContext } from '../diagnostics/project-context.js';
import { detectFramework, generic, type FrameworkAdapter } from '../frameworks/index.js';
import { VITE_CONFIGS } from '../frameworks/shared.js';

export type ProjectDetection = {
  framework: FrameworkAdapter;
  /** Tokens describing the project: the framework id (unless generic),
   * plus `vite`, `typescript`, `tailwind`, and `react` when present. */
  tools: string[];
};

/** Reads the project root once (one directory listing, one package.json
 * read) and works out its framework and toolchain. */
export async function detectProject(dir: string): Promise<ProjectDetection> {
  let ctx;
  try {
    ctx = await loadProjectContext(dir);
  } catch {
    return { framework: generic, tools: [] };
  }

  const framework = detectFramework({ rootEntries: ctx.rootEntries, dependencies: ctx.allDeps });
  const tools: string[] = [];
  if (framework !== generic) tools.push(framework.id);
  const hasViteConfig = VITE_CONFIGS.some((file) => ctx.rootEntries.has(file));
  if ((framework.usesVite || hasViteConfig) && !tools.includes('vite')) tools.push('vite');
  if (ctx.rootEntries.has('tsconfig.json')) tools.push('typescript');
  if ('tailwindcss' in ctx.allDeps) tools.push('tailwind');
  if ('react' in ctx.allDeps) tools.push('react');
  return { framework, tools };
}

export async function detectProjectTools(dir: string): Promise<string[]> {
  return (await detectProject(dir)).tools;
}

export async function detectPackageManager(cwd: string): Promise<string> {
  const result = await detectPM({ programmatic: true, cwd });
  if (result === 'yarn@berry') return 'yarn';
  if (result === 'pnpm@6') return 'pnpm';
  if (result === 'bun') return 'bun';
  return result ?? 'npm';
}
