import consola from 'consola';
import { loadProjectContext } from '../diagnostics/project-context.js';
import { resolveFramework, sourceExtensionsFor } from '../frameworks/index.js';
import { execLocalCommand, runScriptCommand } from '../utils/package-manager-commands.js';
import { testScripts } from '../utils/test-deps.js';
import type { GeneratorOptions, HuskySettings } from './types.js';

/** Every file name lint-staged reads its config from. */
export const LINT_STAGED_CONFIGS = [
  '.lintstagedrc',
  '.lintstagedrc.json',
  '.lintstagedrc.yaml',
  '.lintstagedrc.yml',
  '.lintstagedrc.mjs',
  '.lintstagedrc.cjs',
  '.lintstagedrc.js',
  '.lintstagedrc.ts',
  '.lintstagedrc.mts',
  '.lintstagedrc.cts',
  'lint-staged.config.mjs',
  'lint-staged.config.cjs',
  'lint-staged.config.js',
  'lint-staged.config.ts',
  'lint-staged.config.mts',
  'lint-staged.config.cts',
];

const ESLINT_DEFAULT_EXTENSIONS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'];
const STYLESHEET_EXTENSIONS = new Set(['css', 'scss', 'sass', 'less', 'styl', 'pcss']);

export type HookPlan = {
  /** ESLint runs on staged source files. */
  lint: boolean;
  /** Prettier formats staged files. */
  format: boolean;
};

/** What the pre-commit hook checks: ESLint when it is being set up or is
 * already installed, Prettier when the user asked to format on commit. */
export function hookPlan(
  settings: HuskySettings,
  enabledTools: readonly string[],
  installed: Readonly<Record<string, string>>
): HookPlan {
  return {
    lint: enabledTools.includes('eslint') || 'eslint' in installed,
    format: settings.runFormatOnCommit && (enabledTools.includes('prettier') || 'prettier' in installed),
  };
}

/** Whether setup should install lint-staged for these settings. */
export function needsLintStaged(
  settings: HuskySettings | null | undefined,
  enabledTools: readonly string[],
  installed: Readonly<Record<string, string>>
): boolean {
  if (!settings?.enablePreCommit) return false;
  const plan = hookPlan(settings, enabledTools, installed);
  return plan.lint || plan.format;
}

/** The lint-staged config: ESLint --fix on staged source files, then
 * Prettier on every staged file it understands. Run with --concurrent false,
 * lint-staged applies these in order, never two on one file at once. */
export function lintStagedConfig(plan: HookPlan, extensions: readonly string[]): Record<string, string> {
  // The framework's source extensions plus those `eslint .` lints by
  // default, minus stylesheets: ESLint has no config for them and warns on
  // every staged one.
  const exts = [...new Set([...extensions.map((ext) => ext.replace(/^\./, '')), ...ESLINT_DEFAULT_EXTENSIONS])]
    .filter((ext) => !STYLESHEET_EXTENSIONS.has(ext));
  const config: Record<string, string> = {};
  if (plan.lint) config[`*.{${exts.join(',')}}`] = 'eslint --fix';
  if (plan.format) config['*'] = 'prettier --write --ignore-unknown';
  return config;
}

/** The package.json script a pre-commit hook can run tests with, without
 * starting a watcher: the project's own `test:run`, else the single-run
 * script setup adds for the runner (`test:run` for Vitest, `test` for
 * Jest). Null for Cypress: E2E runs belong in CI. */
export function commitTestScript(
  settings: HuskySettings,
  frameworkId: string,
  projectScripts: Readonly<Record<string, string>> = {}
): string | null {
  if (!settings.runTestsOnCommit || !settings.testRunner || settings.testRunner === 'cypress') return null;
  if (projectScripts['test:run']) return 'test:run';
  const defaults = testScripts(settings.testRunner, frameworkId as Parameters<typeof testScripts>[1]);
  if (defaults['test:run']) return 'test:run';
  return defaults.test ? 'test' : null;
}

export async function generateHuskyConfig(
  options: GeneratorOptions
): Promise<[string, string][]> {
  const huskySettings: HuskySettings | undefined = options.settings?.husky;
  const { enabledTools, detectedTools, packageManager: pm, projectDir } = options;
  const files: [string, string][] = [];
  const ctx = await loadProjectContext(projectDir);
  const framework = resolveFramework(detectedTools);

  if (huskySettings?.enablePreCommit) {
    const plan = hookPlan(huskySettings, enabledTools, ctx.allDeps);
    const lines: string[] = [];
    if (plan.lint || plan.format) {
      // One task at a time, so ESLint and Prettier never edit a file at once.
      lines.push(`${execLocalCommand(pm, 'lint-staged')} --concurrent false`);
      const existing = LINT_STAGED_CONFIGS.find((file) => ctx.rootEntries.has(file))
        ?? (ctx.pkg && 'lint-staged' in ctx.pkg ? 'package.json' : undefined);
      if (existing) {
        consola.info(`lint-staged is already configured (${existing}); keeping it.`);
      } else {
        const config = lintStagedConfig(plan, sourceExtensionsFor(framework));
        files.push(['.lintstagedrc.json', `${JSON.stringify(config, null, 2)}\n`]);
      }
    }
    const testScript = commitTestScript(huskySettings, framework.id, ctx.scripts);
    if (testScript) lines.push(runScriptCommand(pm, testScript));
    else if (huskySettings.runTestsOnCommit && huskySettings.testRunner === 'cypress') {
      consola.warn('Cypress runs are too slow for a pre-commit hook; run them in CI instead. Leaving tests out of the hook.');
    }

    if (lines.length > 0) {
      files.push(['.husky/pre-commit', `${lines.join('\n')}\n`]);
    } else {
      consola.warn('Nothing to run before commits (no ESLint, Prettier or tests selected); skipping the pre-commit hook.');
    }
  }

  if (huskySettings?.enablePrePush && huskySettings.runBuildOnPush) {
    if (ctx.scripts.build) {
      files.push(['.husky/pre-push', `${runScriptCommand(pm, 'build')}\n`]);
    } else {
      consola.warn('package.json has no "build" script; skipping the pre-push hook.');
    }
  }

  // Only emit commit-msg hook when user explicitly opted into commitlint
  if (enabledTools.includes('commitlint')) {
    files.push(['.husky/commit-msg', `${execLocalCommand(pm, 'commitlint')} --edit "$1"\n`]);
  }

  return files;
}
