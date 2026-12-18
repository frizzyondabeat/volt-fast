import type { FilenameConvention } from '../generators/types.js';
import { UsageError } from './errors.js';

export const VALID_TOOLS = [
  'tailwind',
  'eslint',
  'prettier',
  'husky',
  'commitlint',
  'shadcn',
] as const;
export type Tool = (typeof VALID_TOOLS)[number];

/** Tools enabled by `setup --yes` when `--tools` is omitted. Shadcn is left
 * out on purpose: `shadcn init` is an interactive third-party CLI, so it must
 * be asked for explicitly (`--tools ...,shadcn`). */
export const DEFAULT_YES_TOOLS: readonly Tool[] = VALID_TOOLS.filter(
  (tool) => tool !== 'shadcn'
);

/** Splits a comma-separated flag value into trimmed entries, rejecting empty
 * entries and duplicates so typos fail loudly instead of being dropped. */
export function splitCsvStrict(raw: string, flag: string): string[] {
  const entries = raw.split(',').map((entry) => entry.trim());
  if (entries.length === 0 || entries.some((entry) => entry === '')) {
    throw new UsageError(`${flag} contains an empty value: "${raw}".`);
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = entry.toLowerCase();
    if (seen.has(key)) {
      throw new UsageError(`${flag} lists "${entry}" more than once.`);
    }
    seen.add(key);
  }
  return entries;
}

/** Parses `--tools`; every entry must be a known tool. */
export function parseTools(raw: string): Tool[] {
  const entries = splitCsvStrict(raw, '--tools');
  const invalid = entries.filter(
    (entry) => !(VALID_TOOLS as readonly string[]).includes(entry)
  );
  if (invalid.length > 0) {
    throw new UsageError(
      `Unknown value(s) for --tools: ${invalid.join(', ')}. Valid values: ${VALID_TOOLS.join(', ')}.`
    );
  }
  return entries as Tool[];
}

const EXTENSION_PATTERN = /^[a-z0-9]+$/i;

/** Parses an extension list (`--include`). Accepts `ts` or `.ts`; rejects
 * anything that is not a bare alphanumeric extension (e.g. `*.ts`, `ts/x`). */
export function parseExtensions(raw: string, flag = '--include'): string[] {
  const entries = splitCsvStrict(raw, flag).map((entry) => entry.replace(/^\./, ''));
  const invalid = entries.filter((entry) => !EXTENSION_PATTERN.test(entry));
  if (invalid.length > 0) {
    throw new UsageError(
      `Invalid extension(s) for ${flag}: ${invalid.join(', ')}. Use bare extensions such as "ts,tsx,png".`
    );
  }
  return entries.map((entry) => entry.toLowerCase());
}

/** Parses a list of project-relative directories (`--dir`, `--exclude`).
 * Absolute paths and `..` segments are rejected so a scan can never reach
 * outside the project. */
export function parseRelativeDirs(raw: string, flag: string): string[] {
  const entries = splitCsvStrict(raw, flag).map((entry) =>
    entry.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  );
  const invalid = entries.filter(
    (entry) =>
      entry === '' ||
      entry.startsWith('/') ||
      /^[a-z]:/i.test(entry) ||
      entry.split('/').includes('..')
  );
  if (invalid.length > 0) {
    throw new UsageError(
      `Invalid director${invalid.length === 1 ? 'y' : 'ies'} for ${flag}: ${invalid.join(', ')}. Use paths relative to the project, without "..".`
    );
  }
  return entries;
}

export const CONVENTION_ALIASES: Record<string, FilenameConvention> = {
  'kebab-case': 'KEBAB_CASE',
  kebab: 'KEBAB_CASE',
  pascalcase: 'PASCAL_CASE',
  'pascal-case': 'PASCAL_CASE',
  pascal: 'PASCAL_CASE',
  camelcase: 'CAMEL_CASE',
  'camel-case': 'CAMEL_CASE',
  camel: 'CAMEL_CASE',
  'snake-case': 'SNAKE_CASE',
  snake: 'SNAKE_CASE',
};

export const CONVENTION_HELP = 'kebab-case, PascalCase, camelCase, snake_case';

/** Lenient lookup: returns null for an unknown convention. */
export function resolveConvention(input: string): FilenameConvention | null {
  const normalized = input.trim().toLowerCase().replace(/_/g, '-');
  return CONVENTION_ALIASES[normalized] ?? null;
}

/** Strict lookup for `--convention`: throws a UsageError listing valid values. */
export function parseConvention(input: string): FilenameConvention {
  const resolved = resolveConvention(input);
  if (!resolved) {
    throw new UsageError(
      `Unknown value for --convention: "${input}". Valid values: ${CONVENTION_HELP}.`
    );
  }
  return resolved;
}

export type ModeFlags = {
  check?: boolean;
  dryRun?: boolean;
  fix?: boolean;
  json?: boolean;
};

/** Rejects flag combinations that contradict each other, and returns
 * whether the run is read-only. `--json` implies `--check`: both are
 * read-only, so pairing either with a mutating or preview flag is an error
 * rather than silently picking one. */
export function assertCompatibleModes(flags: ModeFlags): { readOnly: boolean } {
  const readOnlyFlag = flags.check ? '--check' : flags.json ? '--json' : null;
  if (readOnlyFlag && flags.fix) {
    throw new UsageError(`${readOnlyFlag} is read-only and cannot be combined with --fix.`);
  }
  if (readOnlyFlag && flags.dryRun) {
    throw new UsageError(`${readOnlyFlag} already makes no changes; drop --dry-run.`);
  }
  return { readOnly: readOnlyFlag !== null };
}

import { TEST_RUNNERS, type TestRunner } from '../frameworks/types.js';

export { TEST_RUNNERS };
export type TestRunnerOption = TestRunner;

/** Parses `--runner` for the `test` command. */
export function parseRunner(input: string): TestRunnerOption {
  const normalized = input.trim().toLowerCase();
  if (!(TEST_RUNNERS as readonly string[]).includes(normalized)) {
    throw new UsageError(
      `Unknown value for --runner: "${input}". Valid values: ${TEST_RUNNERS.join(', ')}.`
    );
  }
  return normalized as TestRunnerOption;
}
