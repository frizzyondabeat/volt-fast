/**
 * Generates test-runner configuration files. Each framework adapter in
 * `src/frameworks` owns its templates (and links the guide it follows); this
 * module only guards against overwriting an existing config and dispatches.
 */

import consola from 'consola';
import { assertRunnerSupported, getFramework } from '../frameworks/index.js';
import { findExistingConfig } from '../utils/find-config.js';
import type { TestFramework, TestRunner } from '../utils/test-deps.js';

export type TestGeneratorOptions = {
  framework: TestFramework;
  runner: TestRunner;
  hasTs: boolean;
  projectDir: string;
};

// ---------------------------------------------------------------------------
// Guard: abort if a config for this runner already exists
// ---------------------------------------------------------------------------
async function guardExistingConfig(
  projectDir: string,
  runner: TestRunner
): Promise<boolean> {
  const vitestCandidates = [
    'vitest.config.ts',
    'vitest.config.mts',
    'vitest.config.js',
    'vitest.config.mjs',
  ];
  const jestCandidates = [
    'jest.config.ts',
    'jest.config.js',
    'jest.config.mjs',
    'jest.config.cjs',
  ];
  const cypressCandidates = [
    'cypress.config.ts',
    'cypress.config.js',
    'cypress.config.mjs',
    'cypress.config.cjs',
  ];

  const candidates =
    runner === 'vitest'
      ? vitestCandidates
      : runner === 'cypress'
        ? cypressCandidates
        : jestCandidates;

  const existing = await findExistingConfig(projectDir, candidates);

  if (existing) {
    consola.warn(
      `Test config already exists (${existing}). Skipping test setup to avoid overwriting.`
    );
    return true;
  }
  return false;
}


// ---------------------------------------------------------------------------
// Main entry point — dispatch to the framework's adapter
// ---------------------------------------------------------------------------
export async function generateTestConfig(
  options: TestGeneratorOptions
): Promise<[string, string][]> {
  const { framework, runner, hasTs, projectDir } = options;
  const adapter = getFramework(framework);
  assertRunnerSupported(adapter, runner);
  if (await guardExistingConfig(projectDir, runner)) return [];
  return adapter.test.files(runner, hasTs, projectDir);
}
