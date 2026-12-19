import { majorVersion, type ProjectContext } from './project-context.js';

/** Highest TypeScript major that typescript-eslint supports. Its latest
 * release (8.76) declares `typescript: >=4.8.4 <6.1.0`; TypeScript 7 is the
 * Go-native compiler, which it cannot load yet. Bump when that changes. */
export const TYPESCRIPT_ESLINT_MAX_TS_MAJOR = 6;

/** Why volt-fast's ESLint setup cannot work with this project's TypeScript,
 * or null when it can. */
export function eslintTypescriptBlocker(allDeps: Record<string, string>): string | null {
  const major = majorVersion(allDeps.typescript);
  if (major === null || major <= TYPESCRIPT_ESLINT_MAX_TS_MAJOR) return null;
  return (
    `This project uses TypeScript ${major}, which typescript-eslint does not support yet ` +
    `(it supports TypeScript up to ${TYPESCRIPT_ESLINT_MAX_TS_MAJOR}.0). ` +
    'Keep your current linter (e.g. oxlint), or pin typescript to ~6 before adding ESLint.'
  );
}

const ESLINT_FLAT_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts'];
const ESLINT_LEGACY_CONFIGS = ['.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml'];

export type SetupBlocker = { code: string; message: string; file?: string };

/**
 * Reasons `setup` must stop before installing anything, because finishing
 * would leave the project broken. Empty when setup can go ahead.
 */
export function setupBlockers(ctx: ProjectContext, tools: readonly string[]): SetupBlocker[] {
  if (ctx.pkgProblem === 'missing') {
    return [{
      code: 'SETUP_NO_PACKAGE_JSON',
      message: `No package.json in ${ctx.dir}. Run setup inside a JavaScript project (or create one with your framework's starter first).`,
    }];
  }
  if (ctx.pkgProblem === 'invalid') {
    return [{ code: 'SETUP_INVALID_PACKAGE_JSON', message: 'package.json is not valid JSON; fix it before running setup.', file: 'package.json' }];
  }

  const blockers: SetupBlocker[] = [];
  if (tools.includes('eslint')) {
    const ts = eslintTypescriptBlocker(ctx.allDeps);
    if (ts) blockers.push({ code: 'SETUP_ESLINT_TS_UNSUPPORTED', message: ts, file: 'package.json' });

    const hasFlat = ESLINT_FLAT_CONFIGS.some((file) => ctx.rootEntries.has(file));
    const legacy = ESLINT_LEGACY_CONFIGS.find((file) => ctx.rootEntries.has(file))
      ?? (ctx.pkg && 'eslintConfig' in ctx.pkg ? 'package.json "eslintConfig"' : undefined);
    if (legacy && !hasFlat) {
      blockers.push({
        code: 'SETUP_ESLINT_LEGACY_CONFIG',
        message:
          `This project uses a legacy ESLint config (${legacy}). Setup installs flat-config ESLint (9, or 10 for Astro), which ignores it, so your current lint would stop working. ` +
          'Migrate to a flat config first (npx @eslint/migrate-config .eslintrc.json), or leave "eslint" out of --tools.',
        file: legacy.startsWith('package.json') ? 'package.json' : legacy,
      });
    }
  }
  if (tools.includes('eslint') && 'astro' in ctx.allDeps && 'eslint-plugin-react' in ctx.allDeps) {
    // eslint-plugin-astro requires ESLint 10; eslint-plugin-react stops at
    // ESLint 9 (and crashes on 10). npm refuses the install; pnpm installs
    // it and lint crashes later.
    blockers.push({
      code: 'SETUP_ESLINT_REACT_PLUGIN_ASTRO',
      message:
        'Astro projects need ESLint 10 (eslint-plugin-astro requires it), but this project has eslint-plugin-react, which does not support ESLint 10 yet. ' +
        'Remove eslint-plugin-react and its entries from your ESLint config first (setup adds the React Hooks rules instead), or leave "eslint" out of --tools.',
      file: 'package.json',
    });
  }
  if (tools.includes('tailwind')) {
    const major = majorVersion(ctx.allDeps.tailwindcss);
    if (major !== null && major < 4) {
      blockers.push({
        code: 'SETUP_TAILWIND_V3',
        message:
          `This project uses Tailwind CSS ${major}. Setup configures Tailwind 4, and mixing the two breaks the build. ` +
          'Upgrade first with the official tool (npx @tailwindcss/upgrade), or leave "tailwind" out of --tools.',
        file: 'package.json',
      });
    }
  }
  return blockers;
}
