import { describe, expect, it } from 'vitest';
import { eslintTypescriptBlocker, TYPESCRIPT_ESLINT_MAX_TS_MAJOR } from '../../src/diagnostics/compat.js';

describe('eslintTypescriptBlocker', () => {
  it.each(['^5.9.0', '~6.0.3', '6'])('allows TypeScript %s', (range) => {
    expect(eslintTypescriptBlocker({ typescript: range })).toBeNull();
  });

  it('blocks TypeScript 7 and says what to do instead', () => {
    const message = eslintTypescriptBlocker({ typescript: '~7.0.2' });
    expect(message).toMatch(/TypeScript 7/);
    expect(message).toMatch(/pin typescript to ~6/);
  });

  it('ignores missing or non-semver ranges', () => {
    expect(eslintTypescriptBlocker({})).toBeNull();
    expect(eslintTypescriptBlocker({ typescript: 'latest' })).toBeNull();
  });

  it('tracks the typescript-eslint support ceiling in one constant', () => {
    expect(TYPESCRIPT_ESLINT_MAX_TS_MAJOR).toBe(6);
  });
});
