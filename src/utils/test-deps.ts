/**
 * Test-runner dependencies and package.json scripts. The per-framework
 * package lists live in each framework adapter (`src/frameworks`).
 *
 * Pure functions — no I/O, fully unit-testable.
 */
import { assertRunnerSupported, getFramework, type TestRunner } from '../frameworks/index.js';

export type { TestRunner } from '../frameworks/index.js';
/** A framework id from the registry (`nextjs`, `vite`, `generic`, ...). */
export type TestFramework = string;

export function calculateTestDependencies(
  framework: TestFramework,
  runner: TestRunner,
  hasTs: boolean
): string[] {
  const adapter = getFramework(framework);
  assertRunnerSupported(adapter, runner);
  return adapter.test.dependencies(runner, hasTs);
}

/** Package.json scripts to add for each runner, or the framework's own
 * (e.g. `ng test` for Angular). */
export function testScripts(runner: TestRunner, framework?: TestFramework): Record<string, string> {
  const own = framework ? getFramework(framework).test.scripts?.(runner) : undefined;
  if (own) return own;
  if (runner === 'vitest') {
    return {
      test: 'vitest',
      'test:run': 'vitest run',
      'test:coverage': 'vitest run --coverage',
    };
  }
  if (runner === 'cypress') {
    return {
      'cy:open': 'cypress open',
      'cy:run': 'cypress run',
    };
  }
  // Jest
  return {
    test: 'jest',
    'test:watch': 'jest --watch',
    'test:coverage': 'jest --coverage',
  };
}
