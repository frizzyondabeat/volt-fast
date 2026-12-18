import { majorVersion } from './project-context.js';

/** Highest TypeScript major that typescript-eslint supports. Its latest
 * release (8.76) declares `typescript: >=4.8.4 <6.1.0`; TypeScript 7 is the
 * Go-native compiler, which it cannot load yet. Bump when that changes. */
export const TYPESCRIPT_ESLINT_MAX_TS_MAJOR = 6;

/** Why volt-fast's ESLint setup cannot work with this project's TypeScript,
 * or null when it can. */
export function eslintTypescriptBlocker(allDeps: Record<string, string>): string | null {
  const major = majorVersion(allDeps.typescript);
  if (major === null || major <= TYPESCRIPT_ESLINT_MAX_TS_MAJOR) return null;
  return (
    `This project uses TypeScript ${major}, which typescript-eslint does not support yet ` +
    `(it supports TypeScript up to ${TYPESCRIPT_ESLINT_MAX_TS_MAJOR}.0). ` +
    'Keep your current linter (e.g. oxlint), or pin typescript to ~6 before adding ESLint.'
  );
}
