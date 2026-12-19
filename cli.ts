#!/usr/bin/env node

import * as clack from '@clack/prompts';
import boxen from 'boxen';
import { bgMagenta, black, bold, dim, white } from 'colorette';
import { Command, CommanderError } from 'commander';
import consola from 'consola';
import { execa } from 'execa';
import { execLocalArgs, prepareWithHusky } from './src/utils/package-manager-commands.js';
import fs from 'fs-extra';
import ora from 'ora';
import path, { dirname } from 'path';
import stripJsonComments from 'strip-json-comments';
import { fileURLToPath } from 'url';
import {
  generateCommitlintConfig,
  generateEslintConfig,
  generateHuskyConfig,
  generatePrettierConfig,
  generateTailwindConfig,
  generateTestConfig,
  needsLintStaged,
} from './src/generators/index.js';
import type {
  FilenameConvention,
  GeneratorFunction,
  GeneratorSettings,
  HuskySettings,
} from './src/generators/types.js';
import { ExitCode, UsageError, type ExitCodeValue } from './src/cli/errors.js';
import {
  assertCompatibleModes,
  CONVENTION_HELP,
  DEFAULT_YES_TOOLS,
  parseConvention,
  parseExtensions,
  parseRunner,
  parseRelativeDirs,
  parseTools,
  TEST_RUNNERS,
  VALID_TOOLS,
  type Tool,
} from './src/cli/options.js';
import {
  buildFixFilenamesReport,
  buildSetupCheckReport,
  buildTestCheckReport,
  scanAssetsWithReport,
} from './src/commands/check-reports.js';
import { runDoctor } from './src/diagnostics/doctor.js';
import type { CommandReport } from './src/diagnostics/types.js';
import { formatReportHuman, formatReportJson } from './src/output/report-output.js';
import {
  DEFAULT_ASSET_DIRS,
  deleteAssets,
  snapshotAssets,
} from './src/utils/asset-scan.js';
import { calculateDependencies } from './src/utils/calculate-deps.js';
import { scanFilenames } from './src/commands/filename-plan.js';
import { setupBlockers } from './src/diagnostics/compat.js';
import { loadProjectContext } from './src/diagnostics/project-context.js';
import { detectPackageManager, detectProject } from './src/utils/detect-project.js';
import { resolveTailwindCssPath } from './src/utils/find-config.js';
import { assertRunnerSupported, shadcnSupported, usesReact } from './src/frameworks/index.js';
import { loadImportAliases } from './src/utils/import-aliases.js';
import { applyRenamePlan, hasUncommittedChanges } from './src/utils/rename-project.js';
import { calculateTestDependencies, testScripts } from './src/utils/test-deps.js';
import type { TestFramework, TestRunner } from './src/utils/test-deps.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// H-4: Lazy-load with fallback so --help/--version never crash on a missing package.json
function loadPkg(): { name?: string; version?: string; description?: string } {
  try {
    return fs.readJSONSync(path.join(__dirname, '../package.json'));
  } catch {
    return {
      name: 'volt-fast',
      version: 'unknown',
      description: 'Configure your frontend project with ease',
    };
  }
}

// ---------------------------------------------------------------------------
// Run mode: interactive vs. non-interactive, human vs. JSON output.
// ---------------------------------------------------------------------------
let promptsAllowed = true;
let jsonOutput = false;

/** Call once at the start of every command action. Non-interactive runs
 * (`--yes`, `--check`, `--json`, `doctor`) can never show a prompt: any
 * prompt reached by mistake fails with a UsageError instead of hanging CI.
 * In JSON mode all logs go to stderr so stdout carries only the JSON. */
function configureRun({ interactive, json }: { interactive: boolean; json: boolean }): void {
  promptsAllowed = interactive;
  jsonOutput = json;
  if (json) {
    consola.options.stdout = process.stderr;
  }
}

function assertCanPrompt(message: string): void {
  if (!promptsAllowed) {
    throw new UsageError(
      `A prompt was reached in non-interactive mode ("${message.split('\n')[0]}"). Pass the missing value as a flag.`
    );
  }
  if (!process.stdin.isTTY) {
    throw new UsageError(
      `Cannot prompt ("${message.split('\n')[0]}"): stdin is not an interactive terminal. Re-run with --yes and the needed flags.`
    );
  }
}

// Guarded wrappers: same signatures as @clack/prompts.
const { cancel, isCancel } = clack;
const confirm: typeof clack.confirm = (opts) => {
  assertCanPrompt(opts.message);
  return clack.confirm(opts);
};
const text: typeof clack.text = (opts) => {
  assertCanPrompt(opts.message);
  return clack.text(opts);
};
const select: typeof clack.select = (opts) => {
  assertCanPrompt(opts.message);
  return clack.select(opts);
};
const multiselect: typeof clack.multiselect = (opts) => {
  assertCanPrompt(opts.message);
  return clack.multiselect(opts);
};

/** Prints a report as JSON (stdout) or human text, and returns its exit code. */
function emitReport(report: CommandReport): ExitCodeValue {
  if (jsonOutput) {
    process.stdout.write(formatReportJson(report));
  } else {
    process.stdout.write(formatReportHuman(report));
  }
  return report.exitCode;
}

/** Shared error boundary for command actions: usage errors and failures
 * both exit with code 2. Sets `process.exitCode` instead of calling
 * `process.exit()` so piped JSON on stdout is never truncated. */
async function runAction(label: string, action: () => Promise<ExitCodeValue | void>): Promise<void> {
  try {
    process.exitCode = (await action()) ?? ExitCode.OK;
  } catch (error) {
    if (error instanceof UsageError) {
      consola.error(error.message);
    } else if (error instanceof Error) {
      consola.error(`${label} failed: ${error.message}`);
    } else {
      consola.error(`${label} failed with an unexpected error.`);
    }
    process.exitCode = ExitCode.ERROR;
  }
}

function printBanner(subtitle: string): void {
  if (jsonOutput) return;
  const G = '\x1b[48;2;191;255;0m  \x1b[0m';   // lime green block
  const D = '\x1b[48;2;58;76;0m  \x1b[0m';     // dark bolt block
  const _ = '  ';                               // empty (terminal bg)
  const logo = [
    `${_}${_}${G}${G}${G}${G}${G}${G}${_}${_}`,
    `${_}${G}${G}${G}${G}${G}${G}${G}${G}${_}`,
    `${G}${G}${G}${G}${G}${D}${D}${D}${G}${G}`,
    `${G}${G}${G}${G}${D}${D}${D}${G}${G}${G}`,
    `${G}${G}${G}${D}${D}${D}${G}${G}${G}${G}`,
    `${G}${D}${D}${D}${D}${D}${D}${D}${G}${G}`,
    `${G}${G}${G}${D}${D}${D}${G}${G}${G}${G}`,
    `${G}${G}${D}${D}${D}${G}${G}${G}${G}${G}`,
    `${_}${G}${G}${G}${G}${G}${G}${G}${G}${_}`,
    `${_}${_}${G}${G}${G}${G}${G}${G}${_}${_}`,
  ].join('\n');
  const { version } = loadPkg();
  console.log('\n' + logo + '\n');
  console.log(bold(white('Volt-fast')) + dim(white(` v${version ?? 'unknown'}`)));
  console.log(dim(white(`${subtitle}\n`)));
}

function handlePromptCancel(
  value: unknown
): asserts value is NonNullable<unknown> {
  if (isCancel(value)) {
    cancel('Operation cancelled.');
    process.exit(0);
  }
}

// M-4: Spinner with elapsed time so users see activity during 30-90s installs
async function runCommand(
  pm: string,
  command: string,
  args: string[],
  cwd: string,
  messages: [string, string, string],
  dryRun: boolean = false,
  yes: boolean = false
): Promise<void> {
  const displayCommand: string =
    pm === 'npm' && command === 'add' ? 'install' : command;

  consola.info(
    boxen(`\n${pm} ${displayCommand} ${args.join(' ')}\n`, {
      title: 'CLI will run the following command:',
      borderStyle: 'round',
      borderColor: 'magenta',
      margin: 1,
      padding: 1,
    })
  );

  if (dryRun) {
    consola.info(`[dry-run] Would run: ${pm} ${displayCommand} ${args.join(' ')}`);
    return;
  }

  if (!yes) {
    const proceed = await confirm({ message: 'Continue?' });
    handlePromptCancel(proceed);
    if (!proceed) {
      consola.info(messages[2]);
      return;
    }
  }

  const spinner = ora(messages[0]).start();
  const startTime = Date.now();
  const ticker = setInterval(() => {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    spinner.text = `${messages[0]} (${elapsed}s elapsed)`;
  }, 1000);

  try {
    await execa(pm, [displayCommand, ...args], { cwd });
    clearInterval(ticker);
    spinner.succeed(messages[1]);
  } catch (error) {
    clearInterval(ticker);
    spinner.fail('Installation failed.');
    throw error;
  }
}

const createConfigFiles =
  (
    enabledTools: string[],
    detectedTools: string[],
    projectDir: string,
    settings: GeneratorSettings,
    packageManager: string,
    dryRun: boolean
  ) =>
  async (label: string, generator: GeneratorFunction): Promise<void> => {
    await writeConfigFiles(
      label,
      generator,
      enabledTools,
      detectedTools,
      projectDir,
      settings,
      packageManager,
      dryRun
    );
  };

async function writeConfigFiles(
  label: string,
  generator: GeneratorFunction,
  enabledTools: string[],
  detectedTools: string[],
  projectDir: string,
  settings: GeneratorSettings,
  packageManager: string,
  dryRun: boolean = false
): Promise<void> {
  const spinner = ora(`Setting up ${label}`).start();
  const files: [string, string][] = await generator({
    enabledTools,
    detectedTools,
    settings,
    packageManager,
    projectDir,
  });
  for (const [filename, content] of files) {
    const filePath = path.resolve(projectDir, filename);
    if (dryRun) {
      spinner.text = `[dry-run] Would write ${bold(filename)}`;
      consola.info(
        `[dry-run] ${filePath}:\n${content.slice(0, 200)}${content.length > 200 ? '...' : ''}`
      );
    } else {
      fs.outputFileSync(filePath, content, 'utf-8');
      spinner.text = `Writing ${bold(filename)}`;
    }
  }
  spinner.succeed(dryRun ? `[dry-run] Would add ${label}` : `Added ${label}`);
}

function validateDirectory(dir: string): string | true {
  const resolved = path.resolve(dir);
  const exists = fs.existsSync(resolved);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  const isDir = stat?.isDirectory();
  if (!exists) {
    return `${bold(dir)} does not exist. Please enter an existing directory; this CLI won't create a full project from scratch.`;
  }
  if (!isDir) {
    return `${bold(dir)} is not a directory.`;
  }
  return true;
}

/** Resolves the target directory. A given directory is always validated;
 * when omitted, non-interactive runs use the current directory and
 * interactive runs prompt for it. Throws UsageError for a bad directory. */
async function resolveProjectDir(projectdir: string | undefined, interactive: boolean): Promise<string> {
  if (projectdir || !interactive) {
    const dir = projectdir ?? '.';
    const check = validateDirectory(dir);
    if (check !== true) throw new UsageError(check);
    return path.resolve(dir);
  }
  const result = await promptProjectDirectory();
  handlePromptCancel(result);
  return path.resolve(result as string);
}

async function promptProjectDirectory(): Promise<string | symbol> {
  return await text({
    message: 'Where would you like to add the config files?',
    initialValue: '.',
    validate: (input: string): string | undefined => {
      const result = validateDirectory(input);
      return result === true ? undefined : result;
    },
  });
}

async function promptTools(): Promise<string[] | symbol> {
  return await multiselect({
    message: `What tools would you like to use?\n${bold('Recommended')}: All of them. They work really well together.`,
    options: [
      { value: 'tailwind', label: 'Tailwind CSS' },
      { value: 'eslint', label: 'ESLint' },
      { value: 'prettier', label: 'Prettier' },
      { value: 'husky', label: 'Husky (git hooks)' },
      {
        value: 'commitlint',
        label: 'Commitlint (enforce conventional commit messages)',
      },
      { value: 'shadcn', label: 'Shadcn UI' },
    ],
  });
}

async function promptCustomHooks(): Promise<boolean | symbol> {
  return await confirm({ message: 'Do you want to include custom React hooks?' });
}

async function promptFilenameConvention(): Promise<
  FilenameConvention | symbol
> {
  return await select({
    message: 'Filename naming convention?',
    options: [
      {
        value: 'KEBAB_CASE',
        label: 'kebab-case',
        hint: 'default — e.g. my-component.tsx',
      },
      {
        value: 'PASCAL_CASE',
        label: 'PascalCase',
        hint: 'e.g. MyComponent.tsx',
      },
      {
        value: 'CAMEL_CASE',
        label: 'camelCase',
        hint: 'e.g. myComponent.tsx',
      },
      {
        value: 'SNAKE_CASE',
        label: 'snake_case',
        hint: 'e.g. my_component.tsx',
      },
    ],
    initialValue: 'KEBAB_CASE',
  });
}

async function promptTailwindCSSFile({
  projectDir,
  detectedTools,
}: {
  projectDir: string;
  detectedTools: string[];
}): Promise<{ cssPath: string | null }> {
  const writeCSSResult = await confirm({ message: 'Write Tailwind CSS file?' });
  handlePromptCancel(writeCSSResult);
  const writeCSS: boolean = writeCSSResult as boolean;

  let cssPath: string | null = null;
  if (writeCSS) {
    const initialCssPath: string = await resolveTailwindCssPath(projectDir, detectedTools);
    const cssPathResult = await text({
      message: 'Where would you like to write the Tailwind CSS file?',
      initialValue: initialCssPath,
    });
    handlePromptCancel(cssPathResult);
    cssPath = cssPathResult as string;
  }
  return { cssPath };
}

async function promptHuskySettings(runners: readonly TestRunner[]): Promise<HuskySettings> {
  const hookTypesResult = await multiselect({
    message: 'Which Husky hooks would you like to set up?',
    options: [
      { value: 'pre-commit', label: 'Pre-commit' },
      { value: 'pre-push', label: 'Pre-push (build)' },
    ],
  });
  handlePromptCancel(hookTypesResult);
  const hookTypes: string[] = hookTypesResult as string[];

  const enablePreCommit = hookTypes.includes('pre-commit');
  const enablePrePush = hookTypes.includes('pre-push');

  let runFormatOnCommit = false;
  let runTestsOnCommit = false;
  let runBuildOnPush = false;
  let testRunner: 'vitest' | 'jest' | 'cypress' | null = null;

  if (enablePreCommit) {
    const formatResult = await confirm({
      message: 'Run format before every commit?',
    });
    handlePromptCancel(formatResult);
    runFormatOnCommit = formatResult as boolean;

    const testsResult = await confirm({
      message: 'Run tests before every commit?',
    });
    handlePromptCancel(testsResult);
    runTestsOnCommit = testsResult as boolean;

    if (runTestsOnCommit) {
      const testRunnerResult = await select({
        message: 'Which test runner should we set up?',
        options: (
          [
            { value: 'vitest', label: 'Vitest', hint: 'unit / component — fast, ESM-native' },
            { value: 'jest', label: 'Jest', hint: 'unit / component — battle-tested' },
            { value: 'cypress', label: 'Cypress', hint: 'E2E, or component testing where supported' },
          ] as const
        ).filter((option) => runners.includes(option.value)),
      });
      handlePromptCancel(testRunnerResult);
      testRunner = testRunnerResult as 'vitest' | 'jest' | 'cypress';
    }
  }

  if (enablePrePush) {
    const buildResult = await confirm({
      message: 'Run build before every push?',
    });
    handlePromptCancel(buildResult);
    runBuildOnPush = buildResult as boolean;
  }

  return {
    enablePreCommit,
    enablePrePush,
    runFormatOnCommit,
    runTestsOnCommit,
    runBuildOnPush,
    testRunner,
  };
}

// M-5: Warn on conflicting existing scripts instead of silently skipping
async function ensurePackageScripts(
  projectDir: string,
  scripts: Record<string, string>
): Promise<void> {
  const packageJsonPath = path.join(projectDir, 'package.json');
  if (!(await fs.pathExists(packageJsonPath))) {
    consola.warn('Could not find package.json to update scripts.');
    return;
  }

  const packageJson = await fs.readJSON(packageJsonPath);
  packageJson.scripts = packageJson.scripts || {};

  let updated = false;
  for (const [scriptName, scriptValue] of Object.entries(scripts)) {
    if (!packageJson.scripts[scriptName]) {
      packageJson.scripts[scriptName] = scriptValue;
      updated = true;
    } else if (packageJson.scripts[scriptName] !== scriptValue) {
      consola.warn(
        `Script ${bold(`"${scriptName}"`)} already exists as ${bold(`"${packageJson.scripts[scriptName]}"`)}, skipping (wanted: "${scriptValue}").`
      );
    }
  }

  if (updated) {
    await fs.writeJSON(packageJsonPath, packageJson, { spaces: 2 });
    consola.success('Updated package.json scripts.');
  }
}

/** Adds `husky` to the "prepare" script, keeping one that already exists
 * (SvelteKit's starter has `svelte-kit sync || echo ''`). */
async function addHuskyToPrepare(projectDir: string): Promise<void> {
  const packageJsonPath = path.join(projectDir, 'package.json');
  const packageJson = await fs.readJSON(packageJsonPath);
  packageJson.scripts = packageJson.scripts || {};
  const current: unknown = packageJson.scripts.prepare;
  const next = prepareWithHusky(typeof current === 'string' ? current : undefined);
  if (next === current) return;
  packageJson.scripts.prepare = next;
  await fs.writeJSON(packageJsonPath, packageJson, { spaces: 2 });
  consola.success(`Set the "prepare" script to ${bold(`"${next}"`)}.`);
}

// Set up Husky the way `husky init` does, minus its default `npm test`
// pre-commit hook (which fails in projects without tests): add the
// "prepare" script so hooks install for everyone who clones, then run the
// installed husky binary once to point git at .husky/.
async function configureHusky(
  projectDir: string,
  pm: string
): Promise<void> {
  await addHuskyToPrepare(projectDir);
  const [bin, ...args] = execLocalArgs(pm, 'husky');
  try {
    const result = await execa(bin, args, { cwd: projectDir });
    const output = `${result.stdout}\n${result.stderr}`;
    if (/can't be found|not a git repository/i.test(output)) {
      consola.warn('This folder is not a git repository yet; hooks will be installed by "prepare" after git init and your next install.');
    } else {
      consola.success('Initialized Husky git hooks.');
    }
  } catch {
    consola.warn(`Could not initialize Husky automatically. Run "${execLocalArgs(pm, 'husky').join(' ')}" in your project.`);
  }
}

async function copyCustomHooks(projectDir: string): Promise<void> {
  const hooksSrc: string = path.join(__dirname, '../templates', 'hooks');
  const hooksDest: string = path.join(projectDir, './hooks');
  await fs.copy(hooksSrc, hooksDest);
  consola.success('Custom hooks copied successfully.');
}

// ---------------------------------------------------------------------------
// Default HuskySettings used in --yes / non-interactive mode
// ---------------------------------------------------------------------------
const DEFAULT_HUSKY_SETTINGS: HuskySettings = {
  enablePreCommit: true,
  enablePrePush: false,
  runFormatOnCommit: false,
  runTestsOnCommit: false,
  runBuildOnPush: false,
  testRunner: null,
};

const setupCommand = new Command('setup')
  .description('Pull in all the dependencies and configuration files you need')
  .argument('[projectdir]', 'Root directory of the project (default with --yes/--check: current directory)')
  // M-2: Non-interactive / CI flags
  .option('--yes', 'Skip all prompts and use defaults (non-interactive / CI mode)')
  .option(
    '--tools <tools>',
    `Comma-separated list of tools to enable (skips the tools prompt).\n  Valid values: ${VALID_TOOLS.join(', ')}\n  Default with --yes: ${DEFAULT_YES_TOOLS.join(', ')} (shadcn is opt-in)`
  )
  .option('--convention <convention>', `Filename convention enforced by ESLint: ${CONVENTION_HELP}`)
  .option('--dry-run', 'Preview what would be written without making any changes')
  .option('--check', 'Read-only: report what setup would change; exit 1 if anything is missing')
  .option('--json', 'Print the --check report as JSON on stdout (implies --check)')
  .action(
    (
      projectdir?: string,
      options?: {
        yes?: boolean;
        tools?: string;
        convention?: string;
        dryRun?: boolean;
        check?: boolean;
        json?: boolean;
      }
    ) =>
      runAction('Setup', async () => {
      // Validate every flag before any prompt, write, or install.
      const { readOnly: check } = assertCompatibleModes(options ?? {});
      const json: boolean = options?.json ?? false;
      const yes: boolean = (options?.yes ?? false) || check;
      const dryRun: boolean = options?.dryRun ?? false;
      const toolsFlag: Tool[] | null = options?.tools ? parseTools(options.tools) : null;
      const conventionFlag: FilenameConvention | null = options?.convention
        ? parseConvention(options.convention)
        : null;
      configureRun({ interactive: !yes, json });

      printBanner(check ? 'Checking your project setup...' : `Let's set up your project!`);

      if (dryRun) {
        consola.info('[dry-run] No files will be written or commands executed.\n');
      }

      // --- Resolve target directory ---
      const resolvedDir: string = await resolveProjectDir(projectdir, !yes);
      const targetDir: string = resolvedDir;
      // Taken before setup writes anything, for the rename step's warning.
      const uncommittedAtStart = await hasUncommittedChanges(resolvedDir);

      // --- Confirm override (skipped in --yes / --dry-run mode) ---
      if (!yes && !dryRun) {
        const proceedWithOverride = await confirm({
          message: `Depending on which tools you enable, we will OVERRIDE these files:
eslint.config.mjs, prettier.config.mjs, commitlint.config.mjs, tailwind CSS entry, .lintstagedrc.json, .husky/pre-commit, .husky/pre-push, .husky/commit-msg

Continue?`,
        });
        handlePromptCancel(proceedWithOverride);
        if (!proceedWithOverride) {
          consola.info('Operation cancelled.');
          return ExitCode.OK;
        }
      }

      // --- Select tools ---
      let selectedTools: string[];
      if (toolsFlag) {
        selectedTools = [...toolsFlag];
      } else if (yes) {
        // Shadcn runs its own interactive CLI, so it is opt-in via --tools.
        selectedTools = [...DEFAULT_YES_TOOLS];
      } else {
        const selectedToolsResult = await promptTools();
        handlePromptCancel(selectedToolsResult);
        selectedTools = selectedToolsResult as string[];
      }

      const { framework, tools: detected } = await detectProject(resolvedDir);
      if (!check) {
        // Fail before installing anything when finishing would leave the
        // project broken (see setupBlockers). --check reports them instead.
        const blockers = setupBlockers(await loadProjectContext(resolvedDir), selectedTools);
        if (blockers.length > 0) throw new UsageError(blockers.map((b) => b.message).join('\n'));
      }
      if (selectedTools.includes('shadcn') && !shadcnSupported(framework, detected)) {
        throw new UsageError(
          framework.shadcn.supported
            ? 'shadcn/ui needs React, and this project does not depend on react; remove "shadcn" from the selected tools.'
            : `shadcn/ui has no official support for ${framework.name}; remove "shadcn" from the selected tools.`
        );
      }

      // --- Filename convention ---
      let filenameConvention: FilenameConvention | null = null;
      if (selectedTools.includes('eslint')) {
        if (conventionFlag) {
          filenameConvention = conventionFlag;
        } else if (yes) {
          filenameConvention = 'KEBAB_CASE';
        } else {
          const filenameConventionResult = await promptFilenameConvention();
          handlePromptCancel(filenameConventionResult);
          filenameConvention = filenameConventionResult as FilenameConvention;
        }
      } else if (conventionFlag) {
        consola.warn('--convention is only used when ESLint is among the selected tools; ignoring it.');
      }

      if (check) {
        const packageManager = await detectPackageManager(resolvedDir);
        const report = await buildSetupCheckReport({
          projectDir: resolvedDir,
          tools: selectedTools as Tool[],
          detected,
          settings: {
            ...(selectedTools.includes('husky') ? { husky: DEFAULT_HUSKY_SETTINGS } : {}),
            ...(filenameConvention ? { filenameConvention } : {}),
          },
          packageManager,
        });
        return emitReport(report);
      }

      // --- Husky settings ---
      let huskySettings: HuskySettings | null = null;
      if (selectedTools.includes('husky')) {
        huskySettings = yes
          ? DEFAULT_HUSKY_SETTINGS
          : await promptHuskySettings(framework.test.runners);
      }

      if (
        huskySettings?.runFormatOnCommit &&
        !selectedTools.includes('prettier')
      ) {
        selectedTools.push('prettier');
      }

      // --- Tailwind CSS path ---
      let tailwindSettings: { cssPath: string | null } | null = null;
      if (selectedTools.includes('tailwind')) {
        if (yes) {
          tailwindSettings = { cssPath: null }; // will use detected default
        } else {
          tailwindSettings = await promptTailwindCSSFile({
            projectDir: resolvedDir,
            detectedTools: detected,
          });
        }
      }

      // --- Custom hooks (React code, so React projects only) ---
      let includeHooks = false;
      if (!yes && usesReact(framework, detected)) {
        const includeHooksResult = await promptCustomHooks();
        handlePromptCancel(includeHooksResult);
        includeHooks = includeHooksResult as boolean;
      }

      const packageManager: string = await detectPackageManager(targetDir);

      // --- Build dependency list ---
      const extraDeps: string[] = [];
      if (needsLintStaged(huskySettings, selectedTools, (await loadProjectContext(resolvedDir)).allDeps)) {
        extraDeps.push('lint-staged');
      }
      if (huskySettings?.runTestsOnCommit && huskySettings.testRunner) {
        extraDeps.push(
          ...calculateTestDependencies(
            framework.id,
            huskySettings.testRunner,
            detected.includes('typescript')
          )
        );
      }

      const dependencies: string[] = Array.from(
        new Set([
          ...calculateDependencies(selectedTools, detected),
          ...extraDeps,
        ])
      );

      const generatorSettings: GeneratorSettings = {
        ...(tailwindSettings ? { tailwind: tailwindSettings } : {}),
        ...(huskySettings ? { husky: huskySettings } : {}),
        ...(filenameConvention ? { filenameConvention } : {}),
      };

      const createFiles = createConfigFiles(
        selectedTools,
        detected,
        resolvedDir,
        generatorSettings,
        packageManager,
        dryRun
      );

      if (dependencies.length > 0) {
        await runCommand(
          packageManager,
          'add',
          ['-D', ...dependencies],
          resolvedDir,
          [
            'Installing dependencies',
            'Installed dependencies successfully',
            'Skipped installation. Please run the above command manually.',
          ],
          dryRun,
          yes
        );
      }

      if (selectedTools.includes('tailwind')) {
        await createFiles('Tailwind CSS', generateTailwindConfig);
      }
      if (selectedTools.includes('prettier')) {
        await createFiles('Prettier', generatePrettierConfig);
      }
      if (selectedTools.includes('eslint')) {
        await createFiles('ESLint', generateEslintConfig);
        // A project's own lint script (Next's `eslint`, Angular's `ng lint`) wins.
        if (!dryRun && !(await loadProjectContext(resolvedDir)).scripts.lint) {
          await ensurePackageScripts(resolvedDir, { lint: 'eslint .' });
        }
      }
      if (selectedTools.includes('commitlint')) {
        await createFiles('Commitlint', generateCommitlintConfig);
      }
      if (selectedTools.includes('husky')) {
        const scriptsToEnsure: Record<string, string> = {};
        if (huskySettings?.runFormatOnCommit) {
          scriptsToEnsure['format:fix'] = 'prettier . --write';
        }
        if (huskySettings?.runTestsOnCommit && huskySettings.testRunner) {
          // Add the full set of test scripts (test, test:run/test:watch, test:coverage)
          Object.assign(scriptsToEnsure, testScripts(huskySettings.testRunner, framework.id));
        }
        if (Object.keys(scriptsToEnsure).length > 0 && !dryRun) {
          await ensurePackageScripts(resolvedDir, scriptsToEnsure);
        }

        // C-2: Init husky FIRST so the hook infrastructure exists before we write files
        if (!dryRun) {
          await configureHusky(resolvedDir, packageManager);
        }
        await createFiles('Husky', generateHuskyConfig);

        // Scaffold the full test runner config if the user opted into tests during
        // husky setup and no config already exists.
        if (huskySettings?.runTestsOnCommit && huskySettings.testRunner) {
          const testFiles = await generateTestConfig({
            framework: framework.id,
            runner: huskySettings.testRunner,
            hasTs: detected.includes('typescript'),
            projectDir: resolvedDir,
          });
          for (const [filename, content] of testFiles) {
            const filePath = path.resolve(resolvedDir, filename);
            if (dryRun) {
              consola.info(`[dry-run] Would write ${bold(filename)}`);
            } else {
              fs.outputFileSync(filePath, content, 'utf-8');
              consola.success(`Written ${bold(filename)}`);
            }
          }
        }
      }
      if (includeHooks && !dryRun) {
        await copyCustomHooks(resolvedDir);
      }

      let shadcnFailed = false;
      if (selectedTools.includes('shadcn')) {
        consola.start('Configuring import aliases for Shadcn UI...');
        try {
          const isVite = framework.usesVite;

          const tsconfigPathsToUpdate = [
            path.join(resolvedDir, 'tsconfig.json'),
          ];

          if (
            isVite &&
            fs.existsSync(path.join(resolvedDir, 'tsconfig.app.json'))
          ) {
            tsconfigPathsToUpdate.push(
              path.join(resolvedDir, 'tsconfig.app.json')
            );
          }

          const srcDir =
            framework.shadcn.srcDir ?? (fs.existsSync(path.join(resolvedDir, 'src')) ? 'src' : null);
          const aliasTarget = srcDir ? `./${srcDir}/*` : './*';

          if (!dryRun) {
            for (const tsconfigPath of tsconfigPathsToUpdate) {
              if (fs.existsSync(tsconfigPath)) {
                const rawTsconfig = fs.readFileSync(tsconfigPath, 'utf-8');
                const tsconfig = JSON.parse(stripJsonComments(rawTsconfig));
                if (!tsconfig.compilerOptions) tsconfig.compilerOptions = {};
                tsconfig.compilerOptions.baseUrl = '.';
                tsconfig.compilerOptions.paths = {
                  ...tsconfig.compilerOptions.paths,
                  '@/*': [aliasTarget],
                };
                fs.writeJSONSync(tsconfigPath, tsconfig, { spaces: 2 });
                consola.success(
                  `Updated ${path.basename(tsconfigPath)} with import aliases.`
                );
              }
            }

            if (isVite) {
              const viteConfigPathTs = path.join(resolvedDir, 'vite.config.ts');
              const viteConfigPathJs = path.join(resolvedDir, 'vite.config.js');

              let viteConfigPath: string | null = null;
              if (fs.existsSync(viteConfigPathTs))
                viteConfigPath = viteConfigPathTs;
              else if (fs.existsSync(viteConfigPathJs))
                viteConfigPath = viteConfigPathJs;

              if (viteConfigPath) {
                let viteConfig = fs.readFileSync(viteConfigPath, 'utf-8');
                // Vite 8 resolves tsconfig paths itself with `resolve.tsconfigPaths`.
                const resolvesPaths =
                  viteConfig.includes('vite-tsconfig-paths') || /tsconfigPaths\s*:\s*true/.test(viteConfig);
                if (!resolvesPaths) {
                  consola.start('Installing vite-tsconfig-paths...');
                  await execa(
                    packageManager,
                    ['add', '-D', 'vite-tsconfig-paths'],
                    { cwd: resolvedDir }
                  );

                  if (
                    !viteConfig.includes(
                      "import tsconfigPaths from 'vite-tsconfig-paths'"
                    )
                  ) {
                    viteConfig =
                      `import tsconfigPaths from 'vite-tsconfig-paths';\n` +
                      viteConfig;
                    viteConfig = viteConfig.replace(
                      /plugins\s*:\s*\[/,
                      'plugins: [tsconfigPaths(), '
                    );
                    fs.writeFileSync(viteConfigPath, viteConfig, 'utf-8');
                    consola.success(
                      'Updated vite.config with tsconfigPaths plugin.'
                    );
                  }
                }
              }
            }

            consola.start('Initializing Shadcn UI...');
            // Under --yes, run shadcn's own non-interactive mode and never
            // hand it our stdin, so it cannot block waiting for input.
            await execa('npx', ['shadcn@latest', 'init', ...(yes ? ['--yes', '--defaults'] : [])], {
              cwd: resolvedDir,
              stdio: yes ? ['ignore', 'inherit', 'inherit'] : 'inherit',
            });
            consola.success('Shadcn UI initialized successfully.');
          } else {
            consola.info(
              `[dry-run] Would patch tsconfig paths (alias: @/* → ${aliasTarget}) and run: npx shadcn@latest init`
            );
          }
        } catch (error) {
          shadcnFailed = true;
          consola.error(
            'Failed to initialize Shadcn UI. You may need to run it manually: npx shadcn@latest init'
          );
          if (error instanceof Error) {
            console.error(error.message);
          }
        }
      }

      // --- Enforce the chosen filename convention on existing source files ---
      if (filenameConvention) {
        consola.log(`\nChecking existing files against the ${bold(filenameConvention)} convention...`);
        await runFixFilenames(resolvedDir, filenameConvention, { dryRun, yes, uncommitted: uncommittedAtStart });
      }

      if (dryRun) {
        consola.success('[dry-run] Preview complete. No files were written.');
      } else {
        consola.log(
          `\u{1F973} Done! You just saved ${bgMagenta(black('a few minutes'))} in your day. Enjoy the little things in life. \u2728`
        );
      }
      return shadcnFailed ? ExitCode.ERROR : ExitCode.OK;
      })
  );

// ---------------------------------------------------------------------------
// `volt-fast test [projectdir]`
// Scaffolds a test runner the detected framework supports. Each adapter in
// src/frameworks owns its templates and links the official guide they follow.
// ---------------------------------------------------------------------------
const testCommand = new Command('test')
  .description('Add a test runner (Vitest, Jest or Cypress, as the framework supports) to an existing project')
  .argument('[projectdir]', 'Root directory of the project (default with --yes/--check: current directory)')
  .option('--yes', 'Skip prompts — auto-detect framework and use --runner (default Vitest)')
  .option('--runner <runner>', `Test runner to set up: ${TEST_RUNNERS.join(', ')} (skips the runner prompt)`)
  .option('--dry-run', 'Preview files that would be written without making changes')
  .option('--check', 'Read-only: report whether a test runner is configured; exit 1 if not')
  .option('--json', 'Print the --check report as JSON on stdout (implies --check)')
  .action(
    (
      projectdir?: string,
      options?: { yes?: boolean; runner?: string; dryRun?: boolean; check?: boolean; json?: boolean }
    ) =>
      runAction('Test setup', async () => {
      const { readOnly: check } = assertCompatibleModes(options ?? {});
      const json: boolean = options?.json ?? false;
      const yes: boolean = (options?.yes ?? false) || check;
      const dryRun: boolean = options?.dryRun ?? false;
      const runnerFlag: TestRunner | null = options?.runner ? parseRunner(options.runner) : null;
      configureRun({ interactive: !yes, json });

      printBanner(check ? 'Checking your test setup...' : `Let's add a test runner to your project!`);

      if (dryRun) {
        consola.info('[dry-run] No files will be written or commands executed.\n');
      }

      // --- Resolve target directory ---
      const resolvedDir = await resolveProjectDir(projectdir, !yes);
      const targetDir = resolvedDir;

      if (check) {
        return emitReport(await buildTestCheckReport(resolvedDir));
      }

      // --- Detect project tools ---
      const { framework: adapter, tools: detected } = await detectProject(resolvedDir);
      const hasTs = detected.includes('typescript');
      const framework: TestFramework = adapter.id;
      if (adapter.id === 'generic') {
        consola.info('No supported framework detected — using generic setup.');
      } else {
        consola.info(`Detected framework: ${bold(adapter.name)}`);
      }

      // --- Select test runner ---
      let runner: TestRunner;
      if (runnerFlag) {
        assertRunnerSupported(adapter, runnerFlag);
        runner = runnerFlag;
        consola.info(`Using runner: ${bold(runner)}`);
      } else if (yes) {
        runner = adapter.test.runners[0];
        consola.info(`Using default runner: ${bold(runner)}`);
      } else {
        const runnerHints: Record<TestRunner, { label: string; hint: string }> = {
          vitest: { label: 'Vitest', hint: 'recommended — fast, ESM-native, unit/component' },
          jest: { label: 'Jest', hint: 'battle-tested, large ecosystem, unit/component' },
          cypress: { label: 'Cypress', hint: 'E2E, or component testing where supported' },
        };
        const runnerResult = await select({
          message: 'Which test runner would you like to use?',
          options: adapter.test.runners.map((value) => ({ value, ...runnerHints[value] })),
          initialValue: adapter.test.runners[0],
        });
        handlePromptCancel(runnerResult);
        runner = runnerResult as TestRunner;
      }

      const packageManager = await detectPackageManager(targetDir ?? '.');

      // --- Show what will be installed ---
      const deps = calculateTestDependencies(framework, runner, hasTs);
      const scripts = testScripts(runner, framework);

      consola.info(
        boxen(
          `Framework : ${framework}\nRunner    : ${runner}\nTypeScript: ${hasTs ? 'yes' : 'no'}\nDeps      : ${deps.join(', ')}\nScripts   : ${Object.entries(scripts).map(([k, v]) => `${k}="${v}"`).join(', ')}`,
          {
            title: 'Test setup summary',
            borderStyle: 'round',
            borderColor: 'cyan',
            padding: 1,
            margin: 1,
          }
        )
      );

      if (!yes && !dryRun) {
        const proceed = await confirm({ message: 'Continue?' });
        handlePromptCancel(proceed);
        if (!proceed) {
          consola.info('Operation cancelled.');
          process.exit(0);
        }
      }

      // --- Install dependencies ---
      if (deps.length > 0) {
        await runCommand(
          packageManager,
          'add',
          ['-D', ...deps],
          resolvedDir,
          [
            'Installing test dependencies',
            'Test dependencies installed',
            'Skipped installation. Run the above command manually.',
          ],
          dryRun,
          yes
        );
      }

      // --- Generate config files ---
      const files = await generateTestConfig({ framework, runner, hasTs, projectDir: resolvedDir });

      for (const [filename, content] of files) {
        const filePath = path.resolve(resolvedDir, filename);
        if (dryRun) {
          consola.info(
            `[dry-run] Would write ${bold(filename)}:\n${content.slice(0, 300)}${content.length > 300 ? '...' : ''}`
          );
        } else {
          fs.outputFileSync(filePath, content, 'utf-8');
          consola.success(`Written ${bold(filename)}`);
        }
      }

      // --- Update package.json scripts ---
      if (!dryRun) {
        await ensurePackageScripts(resolvedDir, scripts);
      } else {
        consola.info(
          `[dry-run] Would add scripts: ${Object.entries(scripts).map(([k, v]) => `"${k}": "${v}"`).join(', ')}`
        );
      }

      if (dryRun) {
        consola.success('[dry-run] Preview complete. No files were written.');
      } else {
        consola.success(
          `Test runner configured! Run ${bold(`${packageManager} ${runner === 'vitest' ? 'test:run' : 'test'}`)} to execute your tests.`
        );
      }
      return ExitCode.OK;
      })
  );

// ---------------------------------------------------------------------------
// `volt-fast fix-filenames [projectdir]`
// Scans a project for source files, renames them to match a chosen
// FilenameConvention, and rewrites imports/requires that reference them.
// ---------------------------------------------------------------------------
/** Scans `resolvedDir` for source files that don't match `convention`,
 * prints the rename/conflict plan, and applies it (rename + import rewrite)
 * unless `dryRun` is set. Shared by the standalone `fix-filenames` command
 * and `setup`'s post-scaffold filename-convention pass — `confirmMessage`
 * is only used by callers that want an extra confirmation prompt before
 * applying (fix-filenames does; setup relies on its own upfront "Continue?"
 * gate instead and passes `undefined`). */
async function runFixFilenames(
  resolvedDir: string,
  convention: FilenameConvention,
  options: {
    dryRun: boolean;
    yes: boolean;
    extensions?: string[];
    confirmMessage?: (renameCount: number) => string;
    /** Whether the project had uncommitted changes before this command
     * touched it (null outside a git repo). */
    uncommitted?: boolean | null;
  }
): Promise<void> {
  consola.info(`Scanning ${bold(resolvedDir)} for source files (respecting .gitignore)...`);
  const { files, plan, framework } = await scanFilenames(resolvedDir, convention, {
    extensions: options.extensions,
  });

  consola.info(
    `Found ${files.length} candidate file(s) (${plan.unchanged.length} already conform to ${convention}).`
  );

  if (plan.renames.length === 0 && plan.conflicts.length === 0) {
    consola.success('Nothing to rename — every file already matches the convention.');
    return;
  }

  if (plan.renames.length > 0) {
    consola.info(
      boxen(plan.renames.map((r) => `${r.from}  ->  ${r.to}`).join('\n'), {
        title: `Renames (${plan.renames.length})`,
        borderStyle: 'round',
        borderColor: 'cyan',
        padding: 1,
        margin: 1,
      })
    );
  }

  if (plan.conflicts.length > 0) {
    consola.warn(
      boxen(
        plan.conflicts.map((c) => `${c.sources.join(', ')}  ->  ${c.targetPath}`).join('\n'),
        {
          title: `Conflicts (${plan.conflicts.length}) — skipped, not renamed`,
          borderStyle: 'round',
          borderColor: 'yellow',
          padding: 1,
          margin: 1,
        }
      )
    );
  }

  if (options.dryRun) {
    consola.success('[dry-run] No files were changed.');
    return;
  }

  if (plan.renames.length > 0 && options.uncommitted !== undefined) {
    if (options.uncommitted === null) {
      consola.warn('This folder is not a git repository, so these renames cannot be reviewed or undone with git.');
    } else if (options.uncommitted) {
      consola.warn('The project has uncommitted changes: the renames will be mixed in with them. Commit first to review or undo the renames on their own.');
    }
  }

  if (!options.yes && options.confirmMessage) {
    const proceed = await confirm({ message: options.confirmMessage(plan.renames.length) });
    handlePromptCancel(proceed);
    if (!proceed) {
      consola.info('Operation cancelled.');
      process.exit(0);
    }
  }

  const result = await applyRenamePlan(resolvedDir, files, plan.renames, {
    dryRun: false,
    aliases: await loadImportAliases(resolvedDir, framework),
  });

  if (!result.usedTsconfig) {
    consola.warn(
      'No tsconfig.json found — path-alias imports (e.g. "@/...") cannot be rewritten, only relative imports.'
    );
  }

  const importsUpdated = new Set(result.applied.flatMap((r) => r.referencesUpdated)).size;
  consola.success(
    `Done. Renamed ${plan.renames.length} file(s), updated imports in ${importsUpdated} file(s).${plan.conflicts.length > 0 ? ` Skipped ${plan.conflicts.length} conflict(s) — see above.` : ''}`
  );

  if (result.manualCheckNeeded.length > 0) {
    consola.warn(
      boxen(result.manualCheckNeeded.join('\n'), {
        title: 'Manual check needed',
        borderStyle: 'round',
        borderColor: 'yellow',
        padding: 1,
        margin: 1,
      })
    );
  }
}

const fixFilenamesCommand = new Command('fix-filenames')
  .description('Rename source files to match a naming convention and update imports')
  .argument('[projectdir]', 'Root directory of the project (default with --yes/--check: current directory)')
  .option('--convention <convention>', `Naming convention: ${CONVENTION_HELP}`)
  .option('--include <extensions>', 'Comma-separated file extensions to scan (default: ts,tsx,js,jsx,css,scss)')
  .option('--yes', 'Skip prompts — use --convention (default kebab-case) and skip the confirmation')
  .option('--dry-run', 'Preview renames and import rewrites without touching disk')
  .option('--check', 'Read-only: list files that violate the convention; exit 1 if any do')
  .option('--json', 'Print the --check report as JSON on stdout (implies --check)')
  .action(
    (
      projectdir?: string,
      options?: {
        convention?: string;
        include?: string;
        yes?: boolean;
        dryRun?: boolean;
        check?: boolean;
        json?: boolean;
      }
    ) =>
      runAction('fix-filenames', async () => {
        const { readOnly: check } = assertCompatibleModes(options ?? {});
        const json: boolean = options?.json ?? false;
        const yes: boolean = (options?.yes ?? false) || check;
        const dryRun: boolean = options?.dryRun ?? false;
        const conventionFlag = options?.convention ? parseConvention(options.convention) : null;
        // Without --include, the project's framework decides (adds .vue, ...).
        const extensions = options?.include ? parseExtensions(options.include) : undefined;
        configureRun({ interactive: !yes, json });

        printBanner(
          check ? 'Checking filenames against your convention...' : 'Renaming files to match your naming convention...'
        );

        if (dryRun) {
          consola.info('[dry-run] No files will be changed.\n');
        }

        const resolvedDir = await resolveProjectDir(projectdir, !yes);

        // --- Resolve convention ---
        let convention: FilenameConvention;
        if (conventionFlag) {
          convention = conventionFlag;
        } else if (yes) {
          convention = 'KEBAB_CASE';
        } else {
          const conventionResult = await promptFilenameConvention();
          handlePromptCancel(conventionResult);
          convention = conventionResult as FilenameConvention;
        }

        if (check) {
          return emitReport(await buildFixFilenamesReport(resolvedDir, convention, extensions));
        }

        await runFixFilenames(resolvedDir, convention, {
          dryRun,
          yes,
          extensions,
          confirmMessage: (renameCount) => `Apply ${renameCount} rename(s) and update imports?`,
          uncommitted: await hasUncommittedChanges(resolvedDir),
        });
        return ExitCode.OK;
      })
  );

/** Prints the used/unused/sourceOriginal/dynamicMaybe breakdown and deletes
 * the `unused` bucket when `options.fix` is set (after confirmation unless
 * `--yes`). Report-only (no prompt, no deletion) when `--fix` is omitted —
 * that's the default, safe mode. Deletion re-validates every path and skips
 * files that changed or vanished since the scan. */
async function runScanAssets(
  resolvedDir: string,
  options: {
    assetDirs?: string[];
    extensions?: string[];
    extraExcludes?: string[];
    fix: boolean;
    dryRun: boolean;
    yes: boolean;
  }
): Promise<ExitCodeValue> {
  const { plan, assetDirs, report } = await scanAssetsWithReport(resolvedDir, options);

  if (assetDirs.length === 0) {
    consola.info(
      `No asset directories found (checked: ${(options.assetDirs ?? DEFAULT_ASSET_DIRS).join(', ')}). Nothing to scan.`
    );
    return ExitCode.OK;
  }

  consola.info(
    `Found ${report.summary.scanned} asset file(s) in ${bold(assetDirs.join(', '))}: ${plan.used.length} used, ${plan.sourceOriginal.length} source original(s), ${plan.dynamicMaybe.length} dynamic-maybe, ${plan.unused.length} unused.`
  );

  if (plan.unused.length === 0 && plan.dynamicMaybe.length === 0) {
    consola.success('Nothing to flag — every asset is reachable from source.');
    return ExitCode.OK;
  }

  if (plan.unused.length > 0) {
    consola.warn(
      boxen(plan.unused.join('\n'), {
        title: `Unused (${plan.unused.length})`,
        borderStyle: 'round',
        borderColor: 'cyan',
        padding: 1,
        margin: 1,
      })
    );
  }

  if (plan.dynamicMaybe.length > 0) {
    consola.warn(
      boxen(
        plan.dynamicMaybe
          .map((d) => `${d.asset}  (dynamic reference in: ${d.matchedIn.join(', ')})`)
          .join('\n'),
        {
          title: `Dynamic — needs manual review (${plan.dynamicMaybe.length})`,
          borderStyle: 'round',
          borderColor: 'yellow',
          padding: 1,
          margin: 1,
        }
      )
    );
    consola.info('Dynamic-path assets are never deleted automatically — check them by hand.');
  }

  if (plan.sourceOriginal.length > 0) {
    consola.info(
      `${plan.sourceOriginal.length} asset(s) kept as source originals (a referenced derivative sibling exists).`
    );
  }

  if (options.dryRun) {
    consola.success('[dry-run] No files were changed.');
    return ExitCode.OK;
  }

  if (!options.fix) {
    consola.info('Run with --fix to delete the unused asset(s) above (after confirmation).');
    return ExitCode.OK;
  }

  if (plan.unused.length === 0) {
    consola.success('Nothing to delete — no unused assets found.');
    return ExitCode.OK;
  }

  // Snapshot right after planning so anything edited while the user reads
  // the report (or confirms) is kept instead of deleted.
  const snapshots = await snapshotAssets(resolvedDir, plan.unused);

  if (!options.yes) {
    const proceed = await confirm({ message: `Delete ${plan.unused.length} unused asset(s)?` });
    handlePromptCancel(proceed);
    if (!proceed) {
      consola.info('Operation cancelled.');
      return ExitCode.OK;
    }
  }

  const outcome = await deleteAssets(resolvedDir, plan.unused, snapshots);
  consola.success(`Done. Deleted ${outcome.deleted.length} unused asset(s).`);
  if (outcome.missing.length > 0) {
    consola.warn(`Already gone, skipped: ${outcome.missing.join(', ')}`);
  }
  if (outcome.changed.length > 0) {
    consola.warn(`Changed since the scan, kept: ${outcome.changed.join(', ')}`);
  }
  if (outcome.rejected.length > 0) {
    consola.error(
      `Refused to delete:\n${outcome.rejected.map((r) => `  ${r.path}: ${r.reason}`).join('\n')}`
    );
    return ExitCode.ERROR;
  }
  return ExitCode.OK;
}

const scanAssetsCommand = new Command('scan-assets')
  .description('Scan for static assets that are never referenced from source, and optionally delete them')
  .argument('[projectdir]', 'Root directory of the project (default with --yes/--check: current directory)')
  .option(
    '--dir <dirs>',
    'Comma-separated asset directories to scan (default: public, static, assets — whichever exist)'
  )
  .option(
    '--exclude <dirs>',
    "Comma-separated extra directories to exclude (always excluded: .next, dist, build, .graphify, and the framework's build output)"
  )
  .option('--include <extensions>', 'Comma-separated asset extensions to scan')
  .option('--fix', 'Delete unused assets after confirmation')
  .option('--yes', 'Skip prompts — non-interactive; combine with --fix to delete without confirming')
  .option('--dry-run', 'Preview results without deleting anything')
  .option('--check', 'Read-only: exit 1 if any asset is unused')
  .option('--json', 'Print the report as JSON on stdout (implies --check)')
  .action(
    (
      projectdir?: string,
      options?: {
        dir?: string;
        exclude?: string;
        include?: string;
        fix?: boolean;
        yes?: boolean;
        dryRun?: boolean;
        check?: boolean;
        json?: boolean;
      }
    ) =>
      runAction('scan-assets', async () => {
        const { readOnly: check } = assertCompatibleModes(options ?? {});
        const json: boolean = options?.json ?? false;
        const yes: boolean = (options?.yes ?? false) || check;
        const dryRun: boolean = options?.dryRun ?? false;
        const fix: boolean = options?.fix ?? false;
        const scanInput = {
          assetDirs: options?.dir ? parseRelativeDirs(options.dir, '--dir') : undefined,
          extraExcludes: options?.exclude ? parseRelativeDirs(options.exclude, '--exclude') : undefined,
          extensions: options?.include ? parseExtensions(options.include) : undefined,
        };
        configureRun({ interactive: !yes, json });

        printBanner('Scanning for unused static assets...');

        if (dryRun) {
          consola.info('[dry-run] No files will be changed.\n');
        }

        const resolvedDir = await resolveProjectDir(projectdir, !yes);

        if (check) {
          return emitReport((await scanAssetsWithReport(resolvedDir, scanInput)).report);
        }

        return runScanAssets(resolvedDir, { ...scanInput, fix, dryRun, yes });
      })
  );

// ---------------------------------------------------------------------------
// `volt-fast doctor [projectdir]`
// Read-only health report: framework, package manager, TypeScript, ESLint,
// Prettier, Tailwind, test runner, Husky, dependencies, filenames, assets.
// ---------------------------------------------------------------------------
const doctorCommand = new Command('doctor')
  .description('Inspect a project and report what is configured, missing, or inconsistent (read-only)')
  .argument('[projectdir]', 'Root directory of the project (default: current directory)')
  .option('--convention <convention>', `Filename convention to check (default: read from eslint.config): ${CONVENTION_HELP}`)
  .option('--json', 'Print the report as JSON on stdout')
  .action((projectdir?: string, options?: { convention?: string; json?: boolean }) =>
    runAction('doctor', async () => {
      const convention = options?.convention ? parseConvention(options.convention) : undefined;
      configureRun({ interactive: false, json: options?.json ?? false });
      printBanner('Checking your project health...');
      const resolvedDir = await resolveProjectDir(projectdir, false);
      return emitReport(await runDoctor(resolvedDir, { convention }));
    })
  );

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

async function main(): Promise<void> {
  // H-4: pkg loaded here so --help/--version never crash on missing package.json
  const pkg = loadPkg();
  const program = new Command()
    .name(pkg.name || 'volt-fast')
    .description(pkg.description || 'Configure your frontend project with ease')
    .version(
      pkg.version || 'unknown',
      '-v, --version',
      'Output the current CLI version'
    );
  const commands = [setupCommand, testCommand, fixFilenamesCommand, scanAssetsCommand, doctorCommand];
  // Commander exits with 1 on bad flags; route those to 2 (invalid usage)
  // so 1 always means "issues found".
  program.exitOverride();
  for (const command of commands) {
    command.exitOverride();
    program.addCommand(command);
  }
  try {
    await program.parseAsync();
  } catch (error) {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode === 0 ? ExitCode.OK : ExitCode.ERROR;
      return;
    }
    throw error;
  }
}

main();
