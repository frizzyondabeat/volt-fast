import { describe, expect, it } from 'vitest';
import { buildReport, type Finding } from '../../src/diagnostics/types.js';
import { formatReportHuman, formatReportJson } from '../../src/output/report-output.js';

const findings: Finding[] = [
  { code: 'B_PASS', severity: 'pass', message: 'fine' },
  { code: 'Z_INFO', severity: 'info', message: 'fyi' },
  { code: 'A_WARN', severity: 'warn', message: 'hmm', file: 'x.ts', fix: 'do it' },
  { code: 'C_ERROR', severity: 'error', message: 'bad' },
];

describe('buildReport', () => {
  it('produces the documented, stable JSON shape', () => {
    const report = buildReport('doctor', '/p', findings, { extra: 1 });

    expect(Object.keys(report)).toEqual([
      'schemaVersion',
      'command',
      'projectDir',
      'ok',
      'exitCode',
      'issues',
      'passed',
      'summary',
    ]);
    expect(report.schemaVersion).toBe(1);
    expect(report.issues.map((i) => i.code)).toEqual(['C_ERROR', 'A_WARN', 'Z_INFO']);
    expect(report.passed.map((i) => i.code)).toEqual(['B_PASS']);
    expect(report.summary).toEqual({ errors: 1, warnings: 1, info: 1, passed: 1, extra: 1 });
  });

  it('exits 1 on errors or warnings, 0 on info/pass only', () => {
    expect(buildReport('x', '/p', findings).exitCode).toBe(1);
    expect(buildReport('x', '/p', [findings[2]]).exitCode).toBe(1);
    const clean = buildReport('x', '/p', [findings[0], findings[1]]);
    expect(clean.exitCode).toBe(0);
    expect(clean.ok).toBe(true);
    expect(buildReport('x', '/p', []).issues).toEqual([]);
  });

  it('is deterministic regardless of input order', () => {
    const a = buildReport('x', '/p', findings);
    const b = buildReport('x', '/p', [...findings].reverse());
    expect(formatReportJson(a)).toBe(formatReportJson(b));
  });
});

describe('formatReportJson', () => {
  it('emits plain parseable JSON with no ANSI codes', () => {
    const out = formatReportJson(buildReport('x', '/p', findings));
    expect(out).not.toMatch(/\u001b\[/);
    expect(JSON.parse(out).command).toBe('x');
    expect(out.endsWith('\n')).toBe(true);
  });
});

describe('formatReportHuman', () => {
  it('lists severities, files and fixes, then a verdict', () => {
    const out = formatReportHuman(buildReport('x', '/p', findings)).replace(/\u001b\[\d+m/g, '');
    expect(out).toContain('ERROR  bad');
    expect(out).toContain('WARN   hmm (x.ts)');
    expect(out).toContain('fix: do it');
    expect(out).toContain('Issues found. 1 error(s), 1 warning(s), 1 info, 1 passed');
  });
});
