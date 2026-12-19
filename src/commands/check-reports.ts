/** Read-only report builders behind each command's `--check` / `--json`
 * mode. They only read the project: no writes, installs, renames, or
 * deletions. They return a `CommandReport`, and the CLI decides how to
 * print it. */
import fs from 'fs-extra';
import path from 'path';
import type { Tool } from '../cli/options.js';
import { checkTestRunner } from '../diagnostics/checks.js';
import { setupBlockers } from '../diagnostics/compat.js';
import { loadProjectContext, majorVersion } from '../diagnostics/project-context.js';
import { buildReport, type CommandReport, type Finding } from '../diagnostics/types.js';
import {
  generateCommitlintConfig,
  generateEslintConfig,
  generateHuskyConfig,
  generatePrettierConfig,
  generateTailwindConfig,
  needsLintStaged,
} from '../generators/index.js';
import type {
  FilenameConvention,
  GeneratorFunction,
  GeneratorSettings,
} from '../generators/types.js';
import {
  computeAssetScanPlan,
  DEFAULT_ASSET_DIRS,
  assetExcludes,
  DEFAULT_ASSET_EXTENSIONS,
  DEFAULT_ASSET_SOURCE_EXTENSIONS,
  gatherAssetUsage,
  type AssetScanPlan,
} from '../utils/asset-scan.js';
import { calculateDependencies } from '../utils/calculate-deps.js';
import { detectProject } from '../utils/detect-project.js';
import { scanFilenames } from './filename-plan.js';

/** `eslint@^9` -> `eslint`, `@scope/pkg@1` -> `@scope/pkg`. */
export function packageName(spec: string): string {
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  return at === -1 ? spec : spec.slice(0, at);
}

export const SETUP_GENERATORS: { tool: Tool; label: string; generate: GeneratorFunction }[] = [
  { tool: 'tailwind', label: 'Tailwind CSS', generate: generateTailwindConfig },
  { tool: 'prettier', label: 'Prettier', generate: generatePrettierConfig },
  { tool: 'eslint', label: 'ESLint', generate: generateEslintConfig },
  { tool: 'commitlint', label: 'Commitlint', generate: generateCommitlintConfig },
  { tool: 'husky', label: 'Husky', generate: generateHuskyConfig },
];

/** `setup --check`: would `setup` with these tools change anything?
 * Missing dependencies, missing generated files, and filename-convention
 * violations are issues; a generated file whose content differs from what
 * exists is `info` only, since teams customize their configs. */
export async function buildSetupCheckReport(input: {
  projectDir: string;
  tools: Tool[];
  detected: string[];
  settings: GeneratorSettings;
  packageManager: string;
}): Promise<CommandReport> {
  const { projectDir, tools, detected, settings, packageManager } = input;
  const ctx = await loadProjectContext(projectDir);
  const findings: Finding[] = [];

  const wantedDeps = [
    ...calculateDependencies(tools, detected),
    ...(tools.includes('husky') && needsLintStaged(settings.husky, tools, ctx.allDeps) ? ['lint-staged'] : []),
  ];
  const missingDeps = wantedDeps.filter((spec) => !(packageName(spec) in ctx.allDeps));
  for (const spec of missingDeps) {
    findings.push({
      code: 'SETUP_DEPENDENCY_MISSING',
      severity: 'warn',
      message: `${packageName(spec)} is not in package.json.`,
      file: 'package.json',
      fix: `${packageManager} add -D ${spec}`,
    });
  }

  // `eslint@^10` wanted, `eslint@^9` installed: setup would upgrade it.
  for (const spec of wantedDeps) {
    const name = packageName(spec);
    const wanted = /^\^(\d+)$/.exec(spec.slice(name.length + 1))?.[1];
    const installed = majorVersion(ctx.allDeps[name]);
    if (wanted === undefined || installed === null || installed === Number(wanted)) continue;
    findings.push({
      code: 'SETUP_DEPENDENCY_WRONG_MAJOR',
      severity: 'warn',
      message: `${name} ${installed} is installed; setup needs ${name} ${wanted}.`,
      file: 'package.json',
      fix: `${packageManager} add -D ${spec}`,
    });
  }

  const files: { path: string; status: 'missing' | 'differs' | 'up-to-date' }[] = [];
  for (const { tool, generate } of SETUP_GENERATORS) {
    if (!tools.includes(tool)) continue;
    const generated = await generate({
      enabledTools: tools,
      detectedTools: detected,
      settings,
      packageManager,
      projectDir,
    });
    for (const [filename, content] of generated) {
      const relative = path.posix.normalize(filename.replace(/\\/g, '/')).replace(/^\.\//, '');
      const absolute = path.resolve(projectDir, filename);
      const existing = await fs.readFile(absolute, 'utf-8').catch(() => null);
      if (existing === null) {
        files.push({ path: relative, status: 'missing' });
        findings.push({
          code: 'SETUP_FILE_MISSING',
          severity: 'warn',
          message: `${relative} would be created (${tool}).`,
          file: relative,
          fix: `volt-fast setup . --yes --tools ${tool}`,
        });
      } else if (existing !== content) {
        files.push({ path: relative, status: 'differs' });
        findings.push({
          code: 'SETUP_FILE_DIFFERS',
          severity: 'info',
          message: `${relative} differs from what setup would generate (${tool}).`,
          file: relative,
        });
      } else {
        files.push({ path: relative, status: 'up-to-date' });
      }
    }
  }

  for (const blocker of setupBlockers(ctx, tools)) {
    findings.push({ code: blocker.code, severity: 'error', message: blocker.message, ...(blocker.file ? { file: blocker.file } : {}) });
  }

  if (tools.includes('shadcn') && !ctx.rootEntries.has('components.json')) {
    findings.push({
      code: 'SETUP_SHADCN_MISSING',
      severity: 'warn',
      message: 'Shadcn UI is not initialized (no components.json).',
      fix: 'npx shadcn@latest init',
    });
  }

  let filenameViolations = 0;
  if (settings.filenameConvention) {
    const { plan } = await scanFilenames(projectDir, settings.filenameConvention);
    filenameViolations = plan.renames.length;
    if (plan.renames.length > 0) {
      findings.push({
        code: 'SETUP_FILENAME_VIOLATION',
        severity: 'warn',
        message: `${plan.renames.length} file(s) would be renamed to follow ${settings.filenameConvention}.`,
        fix: 'volt-fast fix-filenames . --dry-run',
      });
    }
  }

  return buildReport('setup', path.resolve(projectDir), findings, {
    tools,
    missingDependencies: missingDeps.map(packageName),
    files,
    filenameViolations,
  });
}

/** `fix-filenames --check`: one finding per file that would be renamed,
 * one per collision group that would be skipped. */
export async function buildFixFilenamesReport(
  projectDir: string,
  convention: FilenameConvention,
  extensions?: string[]
): Promise<CommandReport> {
  const { files, plan } = await scanFilenames(projectDir, convention, { extensions });
  const findings: Finding[] = [
    ...plan.renames.map(
      (rename): Finding => ({
        code: 'FILENAME_CONVENTION_VIOLATION',
        severity: 'warn',
        message: `Should be renamed to ${rename.to}`,
        file: rename.from,
      })
    ),
    ...plan.conflicts.map(
      (conflict): Finding => ({
        code: 'FILENAME_CONFLICT',
        severity: 'warn',
        message: `${conflict.sources.join(', ')} would all become ${conflict.targetPath}; rename by hand.`,
        file: conflict.sources[0],
      })
    ),
  ];
  return buildReport('fix-filenames', path.resolve(projectDir), findings, {
    convention,
    scanned: files.length,
    conforming: plan.unchanged.length,
    renames: plan.renames,
    conflicts: plan.conflicts,
  });
}

export type ScanAssetsInput = {
  assetDirs?: string[];
  extensions?: string[];
  /** Added to the default and framework excludes. */
  extraExcludes?: string[];
};

/** Runs the asset scan once and returns both the raw plan (for `--fix`)
 * and the report. Unused assets are `warn` issues; dynamic matches are
 * `info`, because they need a human and are never deleted. */
export async function scanAssetsWithReport(
  projectDir: string,
  input: ScanAssetsInput = {}
): Promise<{ plan: AssetScanPlan; assetDirs: string[]; report: CommandReport }> {
  const requested = input.assetDirs ?? DEFAULT_ASSET_DIRS;
  const assetDirs = requested.filter((dir) => fs.existsSync(path.join(projectDir, dir)));
  const empty: AssetScanPlan = { used: [], unused: [], sourceOriginal: [], dynamicMaybe: [] };

  let plan = empty;
  let total = 0;
  if (assetDirs.length > 0) {
    const { assets, usage } = await gatherAssetUsage(
      projectDir,
      assetDirs,
      input.extensions ?? DEFAULT_ASSET_EXTENSIONS,
      DEFAULT_ASSET_SOURCE_EXTENSIONS,
      assetExcludes((await detectProject(projectDir)).framework, input.extraExcludes)
    );
    plan = computeAssetScanPlan(assets, usage);
    total = assets.length;
  }

  const findings: Finding[] = [
    ...plan.unused.map(
      (asset): Finding => ({
        code: 'ASSET_UNUSED',
        severity: 'warn',
        message: 'Not referenced anywhere in source',
        file: asset,
      })
    ),
    ...plan.dynamicMaybe.map(
      (entry): Finding => ({
        code: 'ASSET_DYNAMIC',
        severity: 'info',
        message: `May be built at runtime in ${entry.matchedIn.join(', ')}; review by hand`,
        file: entry.asset,
      })
    ),
  ];

  const report = buildReport('scan-assets', path.resolve(projectDir), findings, {
    assetDirs,
    scanned: total,
    used: plan.used.length,
    unused: plan.unused,
    sourceOriginal: plan.sourceOriginal,
    dynamicMaybe: plan.dynamicMaybe,
  });
  return { plan, assetDirs, report };
}

/** `test --check`: is a test runner configured and wired to a script? */
export async function buildTestCheckReport(projectDir: string): Promise<CommandReport> {
  const ctx = await loadProjectContext(projectDir);
  const { findings, details } = await checkTestRunner(ctx, {});
  return buildReport('test', ctx.dir, findings, details);
}
