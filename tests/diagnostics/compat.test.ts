import { describe, expect, it } from 'vitest';
import { eslintTypescriptBlocker, setupBlockers, TYPESCRIPT_ESLINT_MAX_TS_MAJOR } from '../../src/diagnostics/compat.js';
import type { ProjectContext } from '../../src/diagnostics/project-context.js';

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

describe('setupBlockers', () => {
  const ctx = (overrides: Partial<ProjectContext> = {}): ProjectContext => ({
    dir: '/p',
    pkg: { name: 'x' },
    pkgProblem: null,
    dependencies: {},
    devDependencies: {},
    allDeps: {},
    scripts: {},
    rootEntries: new Set(['package.json']),
    ...overrides,
  } as ProjectContext);
  const codes = (c: ProjectContext, tools: string[]) => setupBlockers(c, tools).map((b) => b.code);

  it('refuses to run without a package.json, or with a broken one', () => {
    expect(codes(ctx({ pkg: null, pkgProblem: 'missing' }), ['prettier'])).toEqual(['SETUP_NO_PACKAGE_JSON']);
    expect(codes(ctx({ pkg: null, pkgProblem: 'invalid' }), ['prettier'])).toEqual(['SETUP_INVALID_PACKAGE_JSON']);
  });

  it.each(['.eslintrc.json', '.eslintrc.cjs', '.eslintrc'])('blocks ESLint setup over a legacy %s', (file) => {
    expect(codes(ctx({ rootEntries: new Set(['package.json', file]) }), ['eslint'])).toEqual(['SETUP_ESLINT_LEGACY_CONFIG']);
  });

  it('blocks ESLint setup in Astro projects that still have eslint-plugin-react (needs ESLint 10)', () => {
    const astroReact = ctx({ allDeps: { astro: '^5', 'eslint-plugin-react': '^7.37' } });
    expect(codes(astroReact, ['eslint'])).toEqual(['SETUP_ESLINT_REACT_PLUGIN_ASTRO']);
    expect(codes(astroReact, ['prettier'])).toEqual([]);
    expect(codes(ctx({ allDeps: { astro: '^5', 'eslint-plugin-react-hooks': '^7.1' } }), ['eslint'])).toEqual([]);
    expect(codes(ctx({ allDeps: { next: '^16', 'eslint-plugin-react': '^7.37' } }), ['eslint'])).toEqual([]);
  });

  it('blocks ESLint setup over an "eslintConfig" key in package.json', () => {
    expect(codes(ctx({ pkg: { eslintConfig: {} } as ProjectContext['pkg'] }), ['eslint'])).toEqual(['SETUP_ESLINT_LEGACY_CONFIG']);
  });

  it('allows a leftover .eslintrc next to a flat config (ESLint 9 uses the flat one)', () => {
    expect(codes(ctx({ rootEntries: new Set(['package.json', '.eslintrc.cjs', 'eslint.config.mjs']) }), ['eslint'])).toEqual([]);
  });

  it.each(['^3.4.17', '~3.0.0', '2'])('blocks Tailwind setup over Tailwind %s and points at the upgrade tool', (range) => {
    const [blocker] = setupBlockers(ctx({ allDeps: { tailwindcss: range } }), ['tailwind']);
    expect(blocker.code).toBe('SETUP_TAILWIND_V3');
    expect(blocker.message).toContain('npx @tailwindcss/upgrade');
  });

  it('allows Tailwind 4 and projects without Tailwind', () => {
    expect(codes(ctx({ allDeps: { tailwindcss: '^4.1.0' } }), ['tailwind'])).toEqual([]);
    expect(codes(ctx(), ['tailwind'])).toEqual([]);
  });

  it('only checks the tools being set up', () => {
    const c = ctx({ allDeps: { tailwindcss: '^3', typescript: '~7.0.0' }, rootEntries: new Set(['package.json', '.eslintrc.json']) });
    expect(codes(c, ['prettier'])).toEqual([]);
  });
});
