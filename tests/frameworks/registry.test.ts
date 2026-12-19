import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectFramework,
  FRAMEWORK_IDS,
  FRAMEWORKS,
  generic,
  getFramework,
  resolveFramework,
  sourceExtensionsFor,
  TEST_RUNNERS,
  usesReact,
  type FrameworkAdapter,
} from '../../src/frameworks/index.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { calculateDependencies } from '../../src/utils/calculate-deps.js';
import { detectProject } from '../../src/utils/detect-project.js';
import { resolveTailwindCssPath } from '../../src/utils/find-config.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-fw-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const signals = (entries: string[], deps: Record<string, string> = {}) => ({
  rootEntries: new Set(entries),
  dependencies: deps,
});

describe('detectFramework', () => {
  it('detects Next.js from its config file', () => {
    expect(detectFramework(signals(['next.config.ts'])).id).toBe('nextjs');
  });

  it('detects Next.js from the dependency alone (next.config is optional)', () => {
    expect(detectFramework(signals([], { next: '^16.0.0' })).id).toBe('nextjs');
  });

  it('prefers Next.js over Vite when both match (e.g. a Vitest vite.config in a Next app)', () => {
    expect(detectFramework(signals(['vite.config.ts', 'next.config.mjs'], { vite: '^8' })).id).toBe(
      'nextjs'
    );
  });

  it('detects Vite + React from vite.config or the vite dependency, with react', () => {
    expect(detectFramework(signals(['vite.config.mts'], { react: '^19' })).id).toBe('vite');
    expect(detectFramework(signals([], { vite: '^8', react: '^19' })).id).toBe('vite');
  });

  it('treats a Vite project without react as vite-generic, not React', () => {
    expect(detectFramework(signals(['vite.config.mts'])).id).toBe('vite-generic');
    expect(detectFramework(signals([], { vite: '^8' })).id).toBe('vite-generic');
  });

  it('falls back to generic', () => {
    expect(detectFramework(signals(['package.json'], { lodash: '^4' }))).toBe(generic);
  });
});

describe('registry lookups', () => {
  it('FRAMEWORK_IDS lists every adapter plus generic, without duplicates', () => {
    expect(FRAMEWORK_IDS).toEqual([...FRAMEWORKS.map((fw) => fw.id), 'generic']);
    expect(new Set(FRAMEWORK_IDS).size).toBe(FRAMEWORK_IDS.length);
  });

  it('getFramework throws for an unknown id and lists the valid ones', () => {
    expect(() => getFramework('ember')).toThrow(/Unknown framework "ember".*nextjs/);
    expect(getFramework('generic')).toBe(generic);
  });

  it('resolveFramework reads the framework token from a detected-tools list', () => {
    expect(resolveFramework(['typescript', 'nextjs']).id).toBe('nextjs');
    expect(resolveFramework(['vite', 'typescript', 'react']).id).toBe('vite');
    expect(resolveFramework(['vite', 'typescript']).id).toBe('vite-generic');
    expect(resolveFramework(['typescript', 'tailwind'])).toBe(generic);
  });
});

/** Paths that some framework protects, and look-alikes that none does. */
const PROTECTION_SAMPLES = [
  'src/app/page.tsx',
  // Next.js names only count where Next looks for them.
  'src/icon.tsx',
  'src/components/page.tsx',
  'lib/middleware.ts',
  'middleware.ts',
  'next-env.d.ts',
  'app/blog/[slug]/layout.tsx',
  'src/proxy.ts',
  'app/opengraph-image.tsx',
  'pages/AboutUs.tsx',
  'src/pages/api/get-user.ts',
  'src/pages/index.astro',
  'src/components/[Id].astro',
  'src/middleware.ts',
  'src/env.d.ts',
  'src/content.config.ts',
  'src/actions/index.ts',
  'app/pages/AboutUs.vue',
  // Lowercase-only names: Node's matchesGlob ignores case on macOS, ESLint does not.
  'layouts/main.vue',
  'app/middleware/Auth.ts',
  'plugins/01.init.ts',
  'server/api/Hello.ts',
  'app.vue',
  'app/error.vue',
  'app.config.ts',
  'src/components/MyCard.vue',
  'src/lib/FormatDate.ts',
  'src/components/pages/MyCard.astro',
  'src/page-header.tsx',
  'src/actions/send-mail.ts',
];

// Every adapter, current and future, must satisfy these.
describe.each([...FRAMEWORKS, generic].map((fw) => [fw.id, fw] as [string, FrameworkAdapter]))(
  'adapter contract: %s',
  (_id, fw) => {
    it('has a name, Tailwind CSS candidates, and relative output dirs', () => {
      expect(fw.name).toBeTruthy();
      expect(fw.tailwind.cssCandidates.length).toBeGreaterThan(0);
      for (const dir of fw.outputDirs) expect(dir).not.toMatch(/^\/|\.\./);
    });

    it('protectedGlobs (for the ESLint rule) match exactly the files isProtectedFile protects', () => {
      for (const sample of PROTECTION_SAMPLES) {
        const byGlob = fw.protectedGlobs.some((glob) => path.posix.matchesGlob(sample, glob));
        expect(byGlob, `${fw.id}: ${sample}`).toBe(fw.isProtectedFile(sample));
      }
    });

    it('lists at least one runner, all known', () => {
      expect(fw.test.runners.length).toBeGreaterThan(0);
      for (const runner of fw.test.runners) expect(TEST_RUNNERS).toContain(runner);
    });

    it.each(fw.test.runners)('returns dependencies and safe relative files for %s', async (runner) => {
      for (const hasTs of [true, false]) {
        expect(fw.test.dependencies(runner, hasTs).length).toBeGreaterThan(0);
        const dir = makeProject({});
        const files = await fw.test.files(runner, hasTs, dir);
        expect(files.length).toBeGreaterThan(0);
        for (const [file, content] of files) {
          expect(path.isAbsolute(file)).toBe(false);
          expect(file.split(/[\\/]/)).not.toContain('..');
          expect(content.length).toBeGreaterThan(0);
        }
      }
    });

    it('imports every identifier its ESLint entries use, and installs every imported package', () => {
      for (const [hasTs, hasReact] of [[true, true], [false, false]]) {
        const contribution = fw.eslint({ hasTs, hasPrettier: true, hasReact });
        const installed = contribution.packages.map((spec) => spec.replace(/(?!^)@.*$/, ''));
        for (const line of contribution.imports) {
          const [, name, pkg] = line.match(/^import (\w+) from '([^']+)';$/) ?? [];
          expect(name, line).toBeTruthy();
          expect(contribution.entries.join('\n')).toContain(name);
          // `eslint-plugin-solid/configs/typescript` comes from `eslint-plugin-solid`.
          const packageName = pkg.split('/').slice(0, pkg.startsWith('@') ? 2 : 1).join('/');
          expect(installed).toContain(packageName);
        }
      }
    });
  }
);

describe('unsupported test runners', () => {
  it('rejects a runner the framework has no setup for, naming the supported ones', async () => {
    const { calculateTestDependencies } = await import('../../src/utils/test-deps.js');
    expect(() => calculateTestDependencies('astro', 'jest', true)).toThrow(
      /jest is not supported for Astro\. Supported runners: vitest, cypress/
    );
  });
});

describe('special-file protection', () => {
  it('Next.js protects its routing files but not ordinary components', () => {
    const next = getFramework('nextjs');
    for (const file of ['src/app/page.tsx', 'app/blog/[slug]/layout.tsx', 'src/proxy.ts', 'app/opengraph-image.tsx']) {
      expect(next.isProtectedFile(file), file).toBe(true);
    }
    expect(next.isProtectedFile('src/components/MyButton.tsx')).toBe(false);
  });

  it('Vite protects nothing, so page.tsx in a Vite app follows the convention', () => {
    expect(getFramework('vite').isProtectedFile('src/page.tsx')).toBe(false);
  });

  it('generic protects every framework’s special files (unknown project: be conservative)', () => {
    expect(generic.isProtectedFile('src/app/page.tsx')).toBe(true);
  });
});

describe('sourceExtensionsFor', () => {
  it('starts from the shared ts/tsx/js/jsx/css/scss set', () => {
    expect(sourceExtensionsFor(generic)).toEqual(['ts', 'tsx', 'js', 'jsx', 'css', 'scss']);
  });
});

describe('detectProject', () => {
  it('reports the framework and toolchain tokens from one read of the root', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({ dependencies: { next: '16.0.0', react: '19.0.0' }, devDependencies: { tailwindcss: '^4' } }),
      'tsconfig.json': '{}',
    });
    const detection = await detectProject(dir);
    expect(detection.framework.id).toBe('nextjs');
    expect(detection.tools).toEqual(['nextjs', 'typescript', 'tailwind', 'react']);
  });

  it('adds the vite token for Vite-based frameworks', async () => {
    const dir = makeProject({
      'package.json': '{"dependencies":{"react":"^19"}}',
      'vite.config.ts': 'export default {}',
    });
    expect((await detectProject(dir)).tools).toEqual(['vite', 'react']);
    const plain = makeProject({ 'package.json': '{}', 'vite.config.ts': 'export default {}' });
    expect((await detectProject(plain)).tools).toEqual(['vite-generic', 'vite']);
  });

  it('returns generic with no tokens for a missing directory', async () => {
    const detection = await detectProject(path.join(os.tmpdir(), 'volt-fast-does-not-exist-xyz'));
    expect(detection).toEqual({ framework: generic, tools: [] });
  });
});

describe('framework-driven generation', () => {
  it('a generic non-React project gets no React lint rules or packages', async () => {
    const dir = makeProject({});
    const [[, content]] = await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools: ['typescript'],
      packageManager: 'npm',
      projectDir: dir,
      settings: {},
    });
    expect(content).not.toContain('eslint-plugin-react');
    expect(content).not.toContain("react: { version: 'detect' }");
    expect(content).toContain('...tseslint.configs.recommended');
    expect(calculateDependencies(['eslint'], ['typescript'])).not.toContain('eslint-plugin-react@^7.37');
  });

  it('a generic project that depends on React keeps the React rules', () => {
    expect(calculateDependencies(['eslint'], ['react'])).toContain('eslint-plugin-react-hooks@^7.1');
  });

  it('Next.js Vitest config imports the tsconfig-paths plugin it uses', async () => {
    const files = await getFramework('nextjs').test.files('vitest', true, makeProject({}));
    const config = files.find(([file]) => file.startsWith('vitest.config'))![1];
    expect(config).toContain("import tsconfigPaths from 'vite-tsconfig-paths'");
    expect(config).toContain('tsconfigPaths()');
  });

  it('uses an existing app/globals.css in a Next.js project without a src dir', async () => {
    const dir = makeProject({ 'app/globals.css': 'body {}' });
    expect(await resolveTailwindCssPath(dir, ['nextjs'])).toBe('./app/globals.css');
    expect(await resolveTailwindCssPath(makeProject({}), ['nextjs'])).toBe('./src/app/globals.css');
  });
});

describe('usesReact (custom React hooks are only offered to React projects)', () => {
  it.each([
    ['nextjs', ['nextjs', 'react'], true],
    ['vite', ['vite', 'react'], true],
    ['react-router', ['react-router', 'react'], true],
    ['astro', ['astro', 'react'], true],
    ['astro', ['astro'], false],
    ['generic', ['react'], true],
    ['generic', [], false],
    ['vite-generic', ['vite-generic', 'vite'], false],
    ['vue', ['vue', 'vite'], false],
    ['nuxt', ['nuxt', 'vue'], false],
    ['sveltekit', ['sveltekit', 'svelte'], false],
    ['angular', ['angular'], false],
    ['solid', ['solid', 'vite'], false],
    // A stray react dependency does not make a Vue project a React one.
    ['vue', ['vue', 'vite', 'react'], false],
  ] as const)('%s with %j -> %s', (id, detected, expected) => {
    expect(usesReact(getFramework(id), detected)).toBe(expected);
  });
});
