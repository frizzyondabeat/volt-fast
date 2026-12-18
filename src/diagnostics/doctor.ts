import { DOCTOR_CHECKS, type DoctorCheckOptions } from './checks.js';
import { loadProjectContext } from './project-context.js';
import { buildReport, type CommandReport, type Finding } from './types.js';

/** Read-only project health check. Never writes, installs, or deletes.
 * Each check runs in isolation: one that throws becomes a
 * `DOCTOR_CHECK_FAILED` error finding instead of aborting the report. */
export async function runDoctor(
  projectDir: string,
  options: DoctorCheckOptions = {}
): Promise<CommandReport> {
  const ctx = await loadProjectContext(projectDir);
  const findings: Finding[] = [];
  const details: Record<string, unknown> = {};

  for (const check of DOCTOR_CHECKS) {
    try {
      const outcome = await check.run(ctx, options);
      findings.push(...outcome.findings);
      Object.assign(details, outcome.details);
    } catch (error) {
      findings.push({
        code: 'DOCTOR_CHECK_FAILED',
        severity: 'error',
        message: `The ${check.id} check failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return buildReport('doctor', ctx.dir, findings, details);
}
