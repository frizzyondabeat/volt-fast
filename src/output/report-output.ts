import { bold, cyan, dim, green, red, yellow } from 'colorette';
import type { CommandReport, Finding, Severity } from '../diagnostics/types.js';

/** JSON for `--json`: one document, no terminal decoration, trailing newline. */
export function formatReportJson(report: CommandReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const LABELS: Record<Severity, (text: string) => string> = {
  error: (text) => red(bold(text)),
  warn: (text) => yellow(bold(text)),
  info: (text) => cyan(text),
  pass: (text) => green(text),
};

function formatFinding(finding: Finding): string {
  const label = LABELS[finding.severity](finding.severity.toUpperCase().padEnd(5));
  const location = finding.file ? dim(` (${finding.file})`) : '';
  const fix = finding.fix ? `\n       ${dim(`fix: ${finding.fix}`)}` : '';
  return `${label}  ${finding.message}${location}${fix}`;
}

/** Human-readable report: issues first (most severe first), then passes. */
export function formatReportHuman(report: CommandReport): string {
  const lines = [...report.issues, ...report.passed].map(formatFinding);
  const { errors, warnings, info, passed } = report.summary as Record<string, number>;
  const verdict = report.ok ? green(bold('No issues found.')) : red(bold('Issues found.'));
  lines.push(
    '',
    `${verdict} ${dim(`${errors} error(s), ${warnings} warning(s), ${info} info, ${passed} passed`)}`
  );
  return `${lines.join('\n')}\n`;
}
