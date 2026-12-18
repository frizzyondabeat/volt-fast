import { ExitCode, type ExitCodeValue } from '../cli/errors.js';

/** `error` and `warn` are issues that fail `--check` / `doctor`;
 * `info` is reported but never fails; `pass` records a healthy check. */
export type Severity = 'error' | 'warn' | 'info' | 'pass';

export type Finding = {
  /** Stable, machine-readable identifier, e.g. `ESLINT_DEP_MISSING`. */
  code: string;
  severity: Severity;
  message: string;
  /** Project-relative file the finding is about, when there is one. */
  file?: string;
  /** Suggested fix, in words or as a command. */
  fix?: string;
};

/** Bumped only on a breaking change to the JSON shape. */
export const REPORT_SCHEMA_VERSION = 1;

export type CommandReport = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  command: string;
  projectDir: string;
  ok: boolean;
  exitCode: ExitCodeValue;
  /** Every finding that is not a `pass`. */
  issues: Finding[];
  /** Healthy checks (populated by `doctor`; empty elsewhere). */
  passed: Finding[];
  /** Command-specific counters and details. */
  summary: Record<string, unknown>;
};

export function isIssue(finding: Finding): boolean {
  return finding.severity === 'error' || finding.severity === 'warn';
}

export function exitCodeForFindings(findings: Finding[]): ExitCodeValue {
  return findings.some(isIssue) ? ExitCode.ISSUES : ExitCode.OK;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warn: 1, info: 2, pass: 3 };

/** Builds the stable report shape shared by `--json` output, `doctor`, and
 * the MCP server. Issues are sorted by severity, then code, for
 * deterministic output. */
export function buildReport(
  command: string,
  projectDir: string,
  findings: Finding[],
  summary: Record<string, unknown> = {}
): CommandReport {
  const sorted = [...findings].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.code.localeCompare(b.code) ||
      (a.file ?? '').localeCompare(b.file ?? '')
  );
  const exitCode = exitCodeForFindings(sorted);
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    command,
    projectDir,
    ok: exitCode === ExitCode.OK,
    exitCode,
    issues: sorted.filter((finding) => finding.severity !== 'pass'),
    passed: sorted.filter((finding) => finding.severity === 'pass'),
    summary: {
      errors: sorted.filter((f) => f.severity === 'error').length,
      warnings: sorted.filter((f) => f.severity === 'warn').length,
      info: sorted.filter((f) => f.severity === 'info').length,
      passed: sorted.filter((f) => f.severity === 'pass').length,
      ...summary,
    },
  };
}
