/** Process exit codes shared by every command.
 *
 * - `OK` (0): the command succeeded and, in `--check` mode, found no issues.
 * - `ISSUES` (1): the command ran fine but found issues (only `--check` /
 *   `doctor` return this — CI can fail on it).
 * - `ERROR` (2): invalid usage or an execution failure. */
export const ExitCode = {
  OK: 0,
  ISSUES: 1,
  ERROR: 2,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/** Thrown for bad flags/arguments or a prompt that cannot be shown. Always
 * raised before any file is written or dependency installed, and always
 * maps to `ExitCode.ERROR`. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}
