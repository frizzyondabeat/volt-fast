import { describe, expect, it } from 'vitest';
import { UsageError } from '../../src/cli/errors.js';
import {
  assertCompatibleModes,
  DEFAULT_YES_TOOLS,
  parseConvention,
  parseExtensions,
  parseRelativeDirs,
  parseRunner,
  parseTools,
  splitCsvStrict,
} from '../../src/cli/options.js';

describe('splitCsvStrict', () => {
  it('trims entries', () => {
    expect(splitCsvStrict(' a , b ', '--x')).toEqual(['a', 'b']);
  });

  it('rejects empty entries', () => {
    expect(() => splitCsvStrict('a,,b', '--x')).toThrow(UsageError);
    expect(() => splitCsvStrict('a,', '--x')).toThrow(/empty value/);
  });

  it('rejects duplicates case-insensitively', () => {
    expect(() => splitCsvStrict('a,A', '--x')).toThrow(/more than once/);
  });
});

describe('parseTools', () => {
  it('accepts valid tools', () => {
    expect(parseTools('tailwind,eslint')).toEqual(['tailwind', 'eslint']);
  });

  it('rejects unknown tools and lists valid values', () => {
    expect(() => parseTools('eslint,unknown-tool')).toThrow(
      /Unknown value\(s\) for --tools: unknown-tool\. Valid values: tailwind, eslint/
    );
  });

  it('rejects fully invalid input instead of silently ignoring it', () => {
    expect(() => parseTools('foo,bar')).toThrow(/foo, bar/);
  });

  it('rejects duplicate tools', () => {
    expect(() => parseTools('eslint,eslint')).toThrow(UsageError);
  });

  it('keeps shadcn out of the --yes defaults', () => {
    expect(DEFAULT_YES_TOOLS).not.toContain('shadcn');
    expect(DEFAULT_YES_TOOLS).toContain('eslint');
  });
});

describe('parseExtensions', () => {
  it('normalizes leading dots and case', () => {
    expect(parseExtensions('.TS,tsx')).toEqual(['ts', 'tsx']);
  });

  it('rejects globs and paths', () => {
    expect(() => parseExtensions('*.ts')).toThrow(/Invalid extension/);
    expect(() => parseExtensions('ts/x')).toThrow(UsageError);
  });
});

describe('parseRelativeDirs', () => {
  it('normalizes ./ prefixes and trailing slashes', () => {
    expect(parseRelativeDirs('./public/,static', '--dir')).toEqual(['public', 'static']);
  });

  it.each(['../outside', '/etc', 'public/../../x', 'C:/x'])('rejects %s', (value) => {
    expect(() => parseRelativeDirs(value, '--dir')).toThrow(UsageError);
  });
});

describe('parseConvention', () => {
  it.each([
    ['kebab-case', 'KEBAB_CASE'],
    ['PascalCase', 'PASCAL_CASE'],
    ['camel', 'CAMEL_CASE'],
    ['snake_case', 'SNAKE_CASE'],
  ])('maps %s to %s', (input, expected) => {
    expect(parseConvention(input)).toBe(expected);
  });

  it('rejects unknown values and lists valid ones', () => {
    expect(() => parseConvention('weird')).toThrow(/Valid values: kebab-case/);
  });
});

describe('parseRunner', () => {
  it('accepts known runners', () => {
    expect(parseRunner('Jest')).toBe('jest');
  });

  it('rejects unknown runners', () => {
    expect(() => parseRunner('mocha')).toThrow(/Valid values: vitest, jest, cypress/);
  });
});

describe('assertCompatibleModes', () => {
  it('treats --check and --json as read-only', () => {
    expect(assertCompatibleModes({ check: true }).readOnly).toBe(true);
    expect(assertCompatibleModes({ json: true }).readOnly).toBe(true);
    expect(assertCompatibleModes({ fix: true }).readOnly).toBe(false);
  });

  it('rejects read-only modes combined with --fix or --dry-run', () => {
    expect(() => assertCompatibleModes({ check: true, fix: true })).toThrow(UsageError);
    expect(() => assertCompatibleModes({ json: true, fix: true })).toThrow(/--json is read-only/);
    expect(() => assertCompatibleModes({ check: true, dryRun: true })).toThrow(/drop --dry-run/);
  });

  it('allows --fix with --dry-run (preview)', () => {
    expect(() => assertCompatibleModes({ fix: true, dryRun: true })).not.toThrow();
  });
});
