import fs from 'fs-extra';
import { PRETTIER_CONFIG_FILES } from '../generators/prettier.js';
import path from 'path';
import stripJsonComments from 'strip-json-comments';
import type { FilenameConvention } from '../generators/types.js';
import {
  computeAssetScanPlan,
  DEFAULT_ASSET_DIRS,
  assetExcludes,
  DEFAULT_ASSET_EXTENSIONS,
  DEFAULT_ASSET_SOURCE_EXTENSIONS,
  gatherAssetUsage,
} from '../utils/asset-scan.js';
import { scanFilenames } from '../commands/filename-plan.js';
import { detectFramework, FRAMEWORKS } from '../frameworks/index.js';
import { majorVersion, presentFiles, type ProjectContext } from './project-context.js';
import { eslintTypescriptBlocker } from './compat.js';
import type { Finding } from './types.js';

/** A check may also contribute details to the report summary. */
export type CheckResult = { findings: Finding[]; details?: Record<string, unknown> };
export type Check = (ctx: ProjectContext, options: DoctorCheckOptions) => Promise<CheckResult>;
export type DoctorCheckOptions = { convention?: FilenameConvention };

const has = (ctx: ProjectContext, dep: string): boolean => dep in ctx.allDeps;
const result = (...findings: Finding[]): CheckResult => ({ findings });

export const checkPackageJson: Check = async (ctx) => {
  if (ctx.pkgProblem === 'missing') {
    return result({
      code: 'PKG_MISSING',
      severity: 'error',
      message: 'No package.json found — most checks cannot run.',
      fix: 'Run this command at the project root, or create package.json (npm init -y).',
    });
  }
  if (ctx.pkgProblem === 'invalid') {
    return result({
      code: 'PKG_INVALID',
      severity: 'error',
      message: 'package.json is not valid JSON.',
      file: 'package.json',
    });
  }
  return result({ code: 'PKG_OK', severity: 'pass', message: 'package.json is valid', file: 'package.json' });
};

export const checkFramework: Check = async (ctx) => {
  const framework = detectFramework({ rootEntries: ctx.rootEntries, dependencies: ctx.allDeps });
  if (framework.id === 'generic') {
    return {
      findings: [
        {
          code: 'FRAMEWORK_UNKNOWN',
          severity: 'info',
          message: `No supported framework detected (supported: ${FRAMEWORKS.map((fw) => fw.name).join(', ')}); framework-specific checks are skipped.`,
        },
      ],
      details: { framework: framework.id, frameworks: [] },
    };
  }

  const findings: Finding[] = [];
  const config = presentFiles(ctx, framework.detect.configFiles)[0];
  const hasDep = framework.detect.dependencies.some((dep) => has(ctx, dep));
  if (config && !hasDep) {
    const dep = framework.detect.dependencies[0];
    findings.push({
      code: 'FRAMEWORK_DEP_MISSING',
      severity: 'warn',
      message: `${config} exists but "${dep}" is not in package.json.`,
      file: config,
      fix: `Add ${dep} as a dependency.`,
    });
  } else {
    findings.push({
      code: 'FRAMEWORK_DETECTED',
      severity: 'pass',
      message: framework.note ? `${framework.name} detected. ${framework.note}` : `${framework.name} detected`,
    });
  }
  return { findings, details: { framework: framework.id, frameworks: [framework.name] } };
};

const LOCKFILES: Record<string, string> = {
  'pnpm-lock.yaml': 'pnpm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'yarn',
  'bun.lockb': 'bun',
  'bun.lock': 'bun',
};

/** The nearest lockfile in a folder above `dir`, stopping at the repo root
 * (a folder with `.git`) or the filesystem root. */
async function findAncestorLockfile(dir: string): Promise<string | null> {
  if (await fs.pathExists(path.join(dir, '.git'))) return null;
  let current = path.dirname(dir);
  let previous = dir;
  while (current !== previous) {
    for (const name of Object.keys(LOCKFILES)) {
      const candidate = path.join(current, name);
      if (await fs.pathExists(candidate)) return candidate;
    }
    if (await fs.pathExists(path.join(current, '.git'))) return null;
    previous = current;
    current = path.dirname(current);
  }
  return null;
}

export const checkPackageManager: Check = async (ctx) => {
  const findings: Finding[] = [];
  const localLockfiles = presentFiles(ctx, Object.keys(LOCKFILES));
  // A workspace package has its lockfile at the workspace root.
  const ancestor = localLockfiles.length === 0 ? await findAncestorLockfile(ctx.dir) : null;
  const lockfiles = ancestor ? [path.relative(ctx.dir, ancestor)] : localLockfiles;
  const managers = [...new Set(lockfiles.map((file) => LOCKFILES[path.basename(file)]))];
  const declared =
    typeof ctx.pkg?.packageManager === 'string' ? ctx.pkg.packageManager.split('@')[0] : null;

  if (managers.length > 1) {
    findings.push({
      code: 'PM_MULTIPLE_LOCKFILES',
      severity: 'warn',
      message: `Lockfiles for several package managers found: ${lockfiles.join(', ')}.`,
      fix: 'Keep the lockfile of the package manager you use and delete the others.',
    });
  }
  if (declared && managers.length > 0 && !managers.includes(declared)) {
    findings.push({
      code: 'PM_MISMATCH',
      severity: 'warn',
      message: `package.json "packageManager" says ${declared}, but the lockfile is for ${managers.join(', ')}.`,
      file: 'package.json',
    });
  }
  if (lockfiles.length === 0) {
    findings.push({
      code: 'PM_NO_LOCKFILE',
      severity: 'info',
      message: 'No lockfile found; installs are not reproducible.',
    });
  } else if (managers.length === 1 && (!declared || declared === managers[0])) {
    const where = ancestor ? ` (workspace lockfile ${lockfiles[0]})` : '';
    findings.push({ code: 'PM_DETECTED', severity: 'pass', message: `Package manager: ${managers[0]}${where}` });
  }
  return { findings, details: { packageManager: declared ?? managers[0] ?? null } };
};

export const checkTypeScript: Check = async (ctx) => {
  const hasConfig = ctx.rootEntries.has('tsconfig.json');
  const hasDep = has(ctx, 'typescript');
  if (!hasConfig && !hasDep) {
    return result({ code: 'TS_NOT_USED', severity: 'info', message: 'TypeScript is not configured.' });
  }
  if (!hasConfig) {
    return result({
      code: 'TS_CONFIG_MISSING',
      severity: 'warn',
      message: 'typescript is installed but there is no tsconfig.json.',
      fix: 'npx tsc --init',
    });
  }
  const findings: Finding[] = [];
  try {
    const raw = await fs.readFile(path.join(ctx.dir, 'tsconfig.json'), 'utf-8');
    JSON.parse(stripJsonComments(raw, { trailingCommas: true }));
  } catch {
    return result({
      code: 'TS_CONFIG_INVALID',
      severity: 'error',
      message: 'tsconfig.json cannot be parsed.',
      file: 'tsconfig.json',
    });
  }
  if (!hasDep) {
    findings.push({
      code: 'TS_DEP_MISSING',
      severity: 'warn',
      message: 'tsconfig.json exists but "typescript" is not in package.json.',
      file: 'tsconfig.json',
      fix: 'Add typescript as a devDependency.',
    });
  } else {
    findings.push({ code: 'TS_CONFIG_OK', severity: 'pass', message: 'TypeScript configuration detected', file: 'tsconfig.json' });
  }
  return { findings };
};

const ESLINT_FLAT = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts'];
const ESLINT_LEGACY = ['.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml'];

export const checkEslint: Check = async (ctx) => {
  const flat = presentFiles(ctx, ESLINT_FLAT);
  const legacy = presentFiles(ctx, ESLINT_LEGACY);
  if (ctx.pkg && 'eslintConfig' in ctx.pkg) legacy.push('package.json#eslintConfig');
  const hasDep = has(ctx, 'eslint');
  const major = majorVersion(ctx.allDeps.eslint);
  const findings: Finding[] = [];

  const tsBlocker = has(ctx, 'typescript-eslint') || has(ctx, '@typescript-eslint/parser')
    ? eslintTypescriptBlocker(ctx.allDeps)
    : null;
  if (tsBlocker) {
    findings.push({ code: 'ESLINT_TS_UNSUPPORTED', severity: 'error', message: tsBlocker, file: 'package.json' });
  }

  if (flat.length === 0 && legacy.length === 0) {
    findings.push(
      hasDep
        ? {
            code: 'ESLINT_CONFIG_MISSING',
            severity: 'warn',
            message: 'eslint is installed but no ESLint config was found.',
            fix: 'volt-fast setup . --yes --tools eslint',
          }
        : { code: 'ESLINT_NOT_CONFIGURED', severity: 'info', message: 'ESLint is not configured.' }
    );
    return { findings };
  }

  const configs = [...flat, ...legacy];
  if (configs.length > 1) {
    findings.push({
      code: 'ESLINT_MULTIPLE_CONFIGS',
      severity: 'warn',
      message: `Several ESLint configs found (${configs.join(', ')}); only one is used.`,
    });
  }
  if (has(ctx, 'astro') && major !== null && major < 10) {
    findings.push({
      code: 'ESLINT_ASTRO_NEEDS_10',
      severity: 'warn',
      message: `eslint-plugin-astro requires ESLint 10, but ESLint ${major} is installed.`,
      file: 'package.json',
      fix: 'volt-fast setup . --yes --tools eslint',
    });
  }
  if (flat.length === 0 && major !== null && major >= 9) {
    findings.push({
      code: 'ESLINT_LEGACY_CONFIG',
      severity: 'warn',
      message: `ESLint ${major} ignores ${legacy[0]} unless ESLINT_USE_FLAT_CONFIG=false.`,
      file: legacy[0],
      fix: 'Migrate to eslint.config.mjs (npx @eslint/migrate-config).',
    });
  }
  if (!hasDep) {
    findings.push({
      code: 'ESLINT_DEP_MISSING',
      severity: 'warn',
      message: `${configs[0]} exists but "eslint" is not in package.json.`,
      file: configs[0],
      fix: 'Add eslint as a devDependency.',
    });
  }
  if (findings.length === 0) {
    findings.push({ code: 'ESLINT_OK', severity: 'pass', message: 'ESLint configuration detected', file: configs[0] });
  }
  if (!ctx.scripts.lint) {
    findings.push({
      code: 'SCRIPT_LINT_MISSING',
      severity: 'info',
      message: 'ESLint is configured but package.json has no "lint" script.',
      file: 'package.json',
    });
  }
  return { findings };
};

const PRETTIER_CONFIGS = PRETTIER_CONFIG_FILES;

export const checkPrettier: Check = async (ctx) => {
  const configs = presentFiles(ctx, PRETTIER_CONFIGS);
  if (ctx.pkg?.prettier) configs.push('package.json#prettier');
  const hasDep = has(ctx, 'prettier');
  const findings: Finding[] = [];

  if (configs.length === 0) {
    findings.push(
      hasDep
        ? { code: 'PRETTIER_DEFAULTS', severity: 'info', message: 'prettier is installed with no config file; defaults apply.' }
        : { code: 'PRETTIER_NOT_CONFIGURED', severity: 'info', message: 'Prettier is not configured.' }
    );
    return { findings };
  }
  if (configs.length > 1) {
    findings.push({
      code: 'PRETTIER_MULTIPLE_CONFIGS',
      severity: 'warn',
      message: `Several Prettier configs found (${configs.join(', ')}); only one is used.`,
    });
  }
  if (!hasDep) {
    findings.push({
      code: 'PRETTIER_DEP_MISSING',
      severity: 'warn',
      message: `${configs[0]} exists but "prettier" is not in package.json.`,
      file: configs[0],
      fix: 'Add prettier as a devDependency.',
    });
  }
  if (findings.length === 0) {
    findings.push({ code: 'PRETTIER_OK', severity: 'pass', message: 'Prettier configuration detected', file: configs[0] });
  }
  return { findings };
};

const TAILWIND_CONFIGS = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts'];

export const checkTailwind: Check = async (ctx) => {
  const config = presentFiles(ctx, TAILWIND_CONFIGS)[0];
  const hasDep = has(ctx, 'tailwindcss');
  if (!config && !hasDep) {
    return result({ code: 'TAILWIND_NOT_CONFIGURED', severity: 'info', message: 'Tailwind CSS is not configured.' });
  }
  if (config && !hasDep) {
    return result({
      code: 'TAILWIND_DEP_MISSING',
      severity: 'warn',
      message: `${config} exists but "tailwindcss" is not in package.json.`,
      file: config,
      fix: 'Add tailwindcss as a devDependency.',
    });
  }
  const major = majorVersion(ctx.allDeps.tailwindcss);
  if (major !== null && major < 4 && !config) {
    return result({
      code: 'TAILWIND_CONFIG_MISSING',
      severity: 'warn',
      message: `Tailwind CSS ${major} needs a tailwind.config file, but none was found.`,
      fix: 'npx tailwindcss init',
    });
  }
  if (major === null || major >= 4) {
    // Tailwind 4 is loaded through a framework integration package.
    const framework = detectFramework({ rootEntries: ctx.rootEntries, dependencies: ctx.allDeps });
    const missing = framework.tailwind.packages.filter((pkg) => !has(ctx, pkg));
    // Any official integration works (Vite projects may use PostCSS).
    const anyIntegration = TAILWIND_INTEGRATIONS.some((pkg) => has(ctx, pkg));
    if (missing.length > 0 && !anyIntegration) {
      return result({
        code: 'TAILWIND_INTEGRATION_MISSING',
        severity: 'warn',
        message: `Tailwind CSS 4 in ${framework.name} needs ${missing.join(', ')}, which is not in package.json.`,
        fix: 'volt-fast setup . --tools tailwind',
      });
    }
  }
  return result({ code: 'TAILWIND_OK', severity: 'pass', message: 'Tailwind CSS detected' });
};

const TEST_RUNNERS = [
  { name: 'Vitest', dep: 'vitest', configs: ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs'] },
  { name: 'Jest', dep: 'jest', configs: ['jest.config.ts', 'jest.config.js', 'jest.config.mjs', 'jest.config.cjs', 'jest.config.json'] },
  { name: 'Cypress', dep: 'cypress', configs: ['cypress.config.ts', 'cypress.config.js', 'cypress.config.mjs', 'cypress.config.cjs'] },
  { name: 'Playwright', dep: '@playwright/test', configs: ['playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs'] },
];

const NPM_PLACEHOLDER_TEST = /no test specified/;

export const checkTestRunner: Check = async (ctx) => {
  const findings: Finding[] = [];
  const runners: string[] = [];
  for (const runner of TEST_RUNNERS) {
    const config = presentFiles(ctx, runner.configs)[0];
    const hasDep = has(ctx, runner.dep);
    if (!config && !hasDep) continue;
    runners.push(runner.name);
    if (config && !hasDep) {
      findings.push({
        code: 'TEST_DEP_MISSING',
        severity: 'warn',
        message: `${config} exists but "${runner.dep}" is not in package.json.`,
        file: config,
        fix: `Add ${runner.dep} as a devDependency.`,
      });
    }
  }

  const unitRunners = runners.filter((name) => name === 'Vitest' || name === 'Jest');
  if (unitRunners.length > 1) {
    findings.push({
      code: 'TEST_MULTIPLE_RUNNERS',
      severity: 'info',
      message: `Both ${unitRunners.join(' and ')} are installed.`,
    });
  }

  const testScript = ctx.scripts.test;
  if (runners.length === 0) {
    findings.push({
      code: 'TEST_NOT_CONFIGURED',
      severity: testScript && !NPM_PLACEHOLDER_TEST.test(testScript) ? 'info' : 'warn',
      message: 'No test runner (Vitest, Jest, Cypress, Playwright) detected.',
      fix: 'volt-fast test . --yes',
    });
  } else if (!testScript || NPM_PLACEHOLDER_TEST.test(testScript)) {
    findings.push({
      code: 'TEST_SCRIPT_MISSING',
      severity: 'warn',
      message: `${runners.join(', ')} installed but package.json has no usable "test" script.`,
      file: 'package.json',
    });
  } else if (!findings.some((f) => f.severity === 'warn')) {
    findings.push({ code: 'TEST_OK', severity: 'pass', message: `Test runner configured (${runners.join(', ')})` });
  }
  return { findings, details: { testRunners: runners } };
};

const PM_BUILTINS = new Set([
  'install', 'i', 'add', 'remove', 'rm', 'update', 'up', 'exec', 'dlx', 'x', 'run', 'ci',
  'audit', 'why', 'outdated', 'publish', 'link', 'unlink', 'init', 'create', 'pack',
]);

/** Package scripts a hook file invokes (`pnpm lint`, `npm run build`, `yarn test`). */
export function scriptsReferencedByHook(content: string): string[] {
  const scripts = new Set<string>();
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const runMatch = line.match(/^(?:npm|pnpm|yarn|bun)\s+run\s+([\w:.-]+)/);
    if (runMatch) {
      scripts.add(runMatch[1]);
      continue;
    }
    const testMatch = line.match(/^(?:npm|pnpm|yarn|bun)\s+test\b/);
    if (testMatch) {
      scripts.add('test');
      continue;
    }
    const shortMatch = line.match(/^(?:pnpm|yarn)\s+([\w:.-]+)/);
    if (shortMatch && !PM_BUILTINS.has(shortMatch[1])) scripts.add(shortMatch[1]);
  }
  return [...scripts];
}

const HOOK_NAMES = ['pre-commit', 'pre-push', 'commit-msg', 'prepare-commit-msg', 'post-merge', 'post-checkout'];

export const checkHusky: Check = async (ctx) => {
  const hasDir = ctx.rootEntries.has('.husky');
  const hasDep = has(ctx, 'husky');
  if (!hasDir && !hasDep) {
    return result({ code: 'HUSKY_NOT_CONFIGURED', severity: 'info', message: 'Husky git hooks are not configured.' });
  }
  if (!hasDir) {
    return result({
      code: 'HUSKY_NOT_INITIALIZED',
      severity: 'warn',
      message: 'husky is installed but the .husky directory is missing.',
      fix: 'npx husky init',
    });
  }

  const findings: Finding[] = [];
  if (!hasDep) {
    findings.push({
      code: 'HUSKY_DEP_MISSING',
      severity: 'warn',
      message: '.husky exists but "husky" is not in package.json.',
      fix: 'Add husky as a devDependency.',
    });
  }
  if (hasDep && !/husky/.test(ctx.scripts.prepare ?? '')) {
    findings.push({
      code: 'HUSKY_PREPARE_MISSING',
      severity: 'warn',
      message: 'No "prepare" script runs husky, so hooks are not installed after a fresh clone.',
      file: 'package.json',
      fix: 'Add "prepare": "husky" to package.json scripts.',
    });
  }

  const hooks: string[] = [];
  for (const hook of HOOK_NAMES) {
    const hookPath = path.join(ctx.dir, '.husky', hook);
    if (!(await fs.pathExists(hookPath))) continue;
    hooks.push(hook);
    const content = await fs.readFile(hookPath, 'utf-8');
    for (const script of scriptsReferencedByHook(content)) {
      if (ctx.pkg && !(script in ctx.scripts)) {
        findings.push({
          code: 'HUSKY_HOOK_SCRIPT_MISSING',
          severity: 'warn',
          message: `.husky/${hook} runs "${script}", which is not a package.json script.`,
          file: `.husky/${hook}`,
        });
      }
    }
    if (/\bcommitlint\b/.test(content) && !has(ctx, '@commitlint/cli')) {
      findings.push({
        code: 'HUSKY_HOOK_DEP_MISSING',
        severity: 'warn',
        message: `.husky/${hook} runs commitlint but "@commitlint/cli" is not in package.json.`,
        file: `.husky/${hook}`,
      });
    }
  }
  if (findings.length === 0) {
    findings.push({
      code: 'HUSKY_OK',
      severity: 'pass',
      message: `Husky hooks configured${hooks.length ? ` (${hooks.join(', ')})` : ''}`,
    });
  }
  return { findings };
};

async function isInstalled(projectDir: string, dep: string): Promise<boolean> {
  let dir = projectDir;
  for (;;) {
    if (await fs.pathExists(path.join(dir, 'node_modules', dep, 'package.json'))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

export const checkDependencies: Check = async (ctx) => {
  if (!ctx.pkg) return { findings: [] };
  const findings: Finding[] = [];

  const duplicated = Object.keys(ctx.dependencies).filter((dep) => dep in ctx.devDependencies);
  for (const dep of duplicated) {
    const same = ctx.dependencies[dep] === ctx.devDependencies[dep];
    findings.push({
      code: 'DEPS_DUPLICATE_DECLARATION',
      severity: 'warn',
      message: same
        ? `"${dep}" is listed in both dependencies and devDependencies.`
        : `"${dep}" is listed in both dependencies (${ctx.dependencies[dep]}) and devDependencies (${ctx.devDependencies[dep]}).`,
      file: 'package.json',
    });
  }

  const declared = [...new Set([...Object.keys(ctx.dependencies), ...Object.keys(ctx.devDependencies)])];
  let notInstalled: string[] = [];
  if (declared.length > 0) {
    if (!ctx.rootEntries.has('node_modules') && !(await isInstalled(ctx.dir, declared[0]))) {
      findings.push({
        code: 'DEPS_NOT_INSTALLED',
        severity: 'info',
        message: 'Dependencies are not installed (no node_modules); install checks skipped.',
      });
    } else {
      const installed = await Promise.all(declared.map((dep) => isInstalled(ctx.dir, dep)));
      notInstalled = declared.filter((_, index) => !installed[index]);
      if (notInstalled.length > 0) {
        findings.push({
          code: 'DEPS_MISSING_FROM_NODE_MODULES',
          severity: 'warn',
          message: `${notInstalled.length} declared package(s) are not installed: ${notInstalled.slice(0, 5).join(', ')}${notInstalled.length > 5 ? ', ...' : ''}.`,
          fix: 'Run your package manager install command.',
        });
      }
    }
  }

  if (findings.every((finding) => finding.severity === 'info')) {
    findings.push({ code: 'DEPS_OK', severity: 'pass', message: 'Declared dependencies are consistent' });
  }
  return { findings, details: { notInstalled } };
};

const CONVENTION_IN_CONFIG = /\b(KEBAB_CASE|PASCAL_CASE|CAMEL_CASE|SNAKE_CASE)\b/;

/** Reads the filename convention volt-fast's ESLint config enforces
 * (eslint-plugin-check-file), if any. */
export async function detectConfiguredConvention(ctx: ProjectContext): Promise<FilenameConvention | null> {
  for (const file of presentFiles(ctx, ESLINT_FLAT)) {
    const content = await fs.readFile(path.join(ctx.dir, file), 'utf-8');
    if (!content.includes('filename-naming-convention')) continue;
    const match = content.match(CONVENTION_IN_CONFIG);
    if (match) return match[1] as FilenameConvention;
  }
  return null;
}

export const checkFilenames: Check = async (ctx, options) => {
  const convention = options.convention ?? (await detectConfiguredConvention(ctx));
  if (!convention) {
    return result({
      code: 'FILENAME_CONVENTION_UNKNOWN',
      severity: 'info',
      message: 'No filename convention configured; pass --convention to check one.',
    });
  }
  const framework = detectFramework({ rootEntries: ctx.rootEntries, dependencies: ctx.allDeps });
  const { files, plan } = await scanFilenames(ctx.dir, convention, { framework });
  const findings: Finding[] = [];
  if (plan.renames.length > 0) {
    findings.push({
      code: 'FILENAME_CONVENTION_VIOLATION',
      severity: 'warn',
      message: `${plan.renames.length} file(s) violate the ${convention} filename convention.`,
      fix: `volt-fast fix-filenames . --convention ${convention.toLowerCase().replace('_', '-')} --dry-run`,
    });
  }
  if (plan.conflicts.length > 0) {
    findings.push({
      code: 'FILENAME_CONFLICT',
      severity: 'warn',
      message: `${plan.conflicts.length} group(s) of files would collide when renamed to ${convention}.`,
    });
  }
  if (findings.length === 0) {
    findings.push({
      code: 'FILENAME_OK',
      severity: 'pass',
      message: `All ${files.length} source file(s) follow ${convention}`,
    });
  }
  return {
    findings,
    details: {
      filenameConvention: convention,
      filenameViolations: plan.renames,
      filenameConflicts: plan.conflicts,
    },
  };
};

/** Tailwind CSS 4's official build integrations. */
const TAILWIND_INTEGRATIONS = ['@tailwindcss/vite', '@tailwindcss/postcss', '@tailwindcss/webpack', '@tailwindcss/cli'];

export const checkAssets: Check = async (ctx) => {
  const assetDirs = DEFAULT_ASSET_DIRS.filter((dir) => ctx.rootEntries.has(dir));
  if (assetDirs.length === 0) return { findings: [] };
  const { assets, usage } = await gatherAssetUsage(
    ctx.dir,
    assetDirs,
    DEFAULT_ASSET_EXTENSIONS,
    DEFAULT_ASSET_SOURCE_EXTENSIONS,
    assetExcludes(detectFramework({ rootEntries: ctx.rootEntries, dependencies: ctx.allDeps }))
  );
  const plan = computeAssetScanPlan(assets, usage);
  const findings: Finding[] = [];
  if (plan.unused.length > 0) {
    findings.push({
      code: 'ASSETS_UNUSED',
      severity: 'warn',
      message: `${plan.unused.length} asset(s) appear unused.`,
      fix: 'volt-fast scan-assets . (review, then --fix)',
    });
  }
  if (plan.dynamicMaybe.length > 0) {
    findings.push({
      code: 'ASSETS_DYNAMIC',
      severity: 'info',
      message: `${plan.dynamicMaybe.length} asset(s) may be referenced dynamically; review by hand.`,
    });
  }
  if (findings.length === 0) {
    findings.push({ code: 'ASSETS_OK', severity: 'pass', message: `All ${assets.length} asset(s) are referenced` });
  }
  return { findings, details: { unusedAssets: plan.unused } };
};

/** Run order = report order for passes; issues are re-sorted by severity. */
export const DOCTOR_CHECKS: { id: string; run: Check }[] = [
  { id: 'package-json', run: checkPackageJson },
  { id: 'framework', run: checkFramework },
  { id: 'package-manager', run: checkPackageManager },
  { id: 'typescript', run: checkTypeScript },
  { id: 'eslint', run: checkEslint },
  { id: 'prettier', run: checkPrettier },
  { id: 'tailwind', run: checkTailwind },
  { id: 'test-runner', run: checkTestRunner },
  { id: 'husky', run: checkHusky },
  { id: 'dependencies', run: checkDependencies },
  { id: 'filenames', run: checkFilenames },
  { id: 'assets', run: checkAssets },
];
