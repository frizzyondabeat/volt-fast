/** Regression tests for the review findings on the adapter registry. */
import { execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanAssetsWithReport } from '../../src/commands/check-reports.js';
import { eslintTypescriptBlocker } from '../../src/diagnostics/compat.js';
import { runDoctor } from '../../src/diagnostics/doctor.js';
import { majorVersion } from '../../src/diagnostics/project-context.js';
import { generic, getFramework } from '../../src/frameworks/index.js';
import {
  injectVitePlugin,
  maskComments,
  patchPostcssForTailwind,
  vitestConfigExtendingVite,
} from '../../src/frameworks/shared.js';
import { generateEslintConfig } from '../../src/generators/eslint.js';
import { assetExcludes } from '../../src/utils/asset-scan.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-review-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

describe('PostCSS patching', () => {
  it('keeps an array of plugins an array in .postcssrc.json', async () => {
    const dir = makeProject({ '.postcssrc.json': '{ "plugins": ["autoprefixer"] }' });
    const [[, content]] = await patchPostcssForTailwind(dir);
    expect(JSON.parse(content).plugins).toEqual(['@tailwindcss/postcss', 'autoprefixer']);
  });

  it('replaces the Tailwind 3 tailwindcss entry, which Tailwind 4 rejects', async () => {
    const json = makeProject({ '.postcssrc.json': '{ "plugins": { "tailwindcss": {}, "autoprefixer": {} } }' });
    const [[, jsonOut]] = await patchPostcssForTailwind(json);
    expect(JSON.parse(jsonOut).plugins).toEqual({ '@tailwindcss/postcss': {}, autoprefixer: {} });

    const js = makeProject({
      'postcss.config.js': 'module.exports = {\n  plugins: {\n    tailwindcss: {},\n    autoprefixer: {},\n  },\n};\n',
    });
    const [[, jsOut]] = await patchPostcssForTailwind(js);
    expect(jsOut).toBe("module.exports = {\n  plugins: {\n    '@tailwindcss/postcss': {},\n    autoprefixer: {},\n  },\n};\n");
  });

  it('ignores a plugins block and a package name that only appear in comments', async () => {
    const dir = makeProject({
      'postcss.config.mjs':
        '// plugins: { legacy example }\n// Add @tailwindcss/postcss when enabling Tailwind\nexport default {\n  plugins: { autoprefixer: {} },\n};\n',
    });
    const [[, content]] = await patchPostcssForTailwind(dir);
    expect(content.split('\n').slice(0, 2)).toEqual([
      '// plugins: { legacy example }',
      '// Add @tailwindcss/postcss when enabling Tailwind',
    ]);
    expect(content).toContain("plugins: {\n    '@tailwindcss/postcss': {}, autoprefixer: {} }");
    // The result is still valid JavaScript.
    const file = path.join(dir, 'check.mjs');
    fs.writeFileSync(file, content);
    expect(() => execFileSync(process.execPath, ['--check', file])).not.toThrow();
  });

  it('maskComments keeps offsets and strings', () => {
    const source = "const a = '//not a comment'; // real\n/* block */ const b = 1;";
    const masked = maskComments(source);
    expect(masked).toHaveLength(source.length);
    expect(masked).toContain("'//not a comment'");
    expect(masked).not.toContain('real');
    expect(masked).not.toContain('block');
  });

  it('does not inject a Vite plugin into a commented-out plugins array', () => {
    const out = injectVitePlugin('// plugins: [old()]\nexport default { plugins: [react()] };\n', 't', 'pkg', 't()');
    expect(out).toContain('// plugins: [old()]');
    expect(out).toContain('plugins: [t(), react()]');
  });
});

describe('vitest.config extending a Vite config', () => {
  it('resolves a function-form Vite config before merging (mergeConfig rejects functions)', () => {
    const ts = vitestConfigExtendingVite({ viteConfigFile: 'vite.config.ts', ts: true, body: '{ test: {} }' });
    expect(ts).toContain("import viteConfig from './vite.config';");
    expect(ts).toContain('async function resolveViteConfig(config: ViteUserConfigExport, env: ConfigEnv)');
    expect(ts).toContain('mergeConfig(await resolveViteConfig(viteConfig, env), { test: {} })');
    const js = vitestConfigExtendingVite({ viteConfigFile: 'vite.config.js', ts: false, body: '{ test: {} }' });
    expect(js).toContain('async function resolveViteConfig(config, env)');
    expect(js).not.toContain('type ');
  });

  it('the Vite React adapter extends a .cjs config too', async () => {
    const dir = makeProject({ 'vite.config.cjs': 'module.exports = {};' });
    const files = await getFramework('vite').test.files('vitest', true, dir);
    expect(files[0][1]).toContain("import viteConfig from './vite.config.cjs';");
  });
});

describe('Next.js special files are protected only where Next looks for them', () => {
  const next = getFramework('nextjs');
  it.each([
    ['app/icon.tsx', true],
    ['src/app/blog/page.tsx', true],
    ['middleware.ts', true],
    ['src/instrumentation.ts', true],
    ['pages/_app.tsx', true],
    ['next-env.d.ts', true],
    ['src/icon.tsx', false],
    ['src/components/page.tsx', false],
    ['lib/middleware.ts', false],
  ])('%s protected: %s', (file, expected) => {
    expect(next.isProtectedFile(file)).toBe(expected);
  });

  it('a generic project can rename src/icon.tsx', () => {
    expect(generic.isProtectedFile('src/icon.tsx')).toBe(false);
  });
});

describe('TypeScript version from an npm alias', () => {
  it('reads the major after the alias', () => {
    expect(majorVersion('npm:typescript@~7.0.2')).toBe(7);
    expect(majorVersion('npm:@scope/ts@^6.0.0')).toBe(6);
    expect(eslintTypescriptBlocker({ typescript: 'npm:typescript@~7.0.2' })).not.toBeNull();
  });
});

describe('doctor: Tailwind integration', () => {
  it('accepts the PostCSS integration in a Vite project', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({
        devDependencies: { vite: '^8', tailwindcss: '^4.1.0', '@tailwindcss/postcss': '^4.1.0' },
      }),
    });
    const report = await runDoctor(dir, {});
    expect(report.issues.map((f) => f.code)).not.toContain('TAILWIND_INTEGRATION_MISSING');
  });
});

describe('generated ESLint ignores', () => {
  it('a generic project does not ignore build/, which may be authored code', async () => {
    const [[, content]] = await generateEslintConfig({
      enabledTools: ['eslint'],
      detectedTools: [],
      packageManager: 'pnpm',
      projectDir: makeProject({}),
      settings: {},
    });
    expect(content).toContain('ignores: ["dist/**"]');
  });
});

describe('asset-scan excludes', () => {
  it("adds only the detected framework's output folders, anchored at the root", () => {
    expect(assetExcludes(getFramework('nextjs'))).toContain('/out');
    expect(assetExcludes(getFramework('vite'))).not.toContain('/out');
  });

  it('keeps an asset referenced from src/out/ in a non-Next project (regression)', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({ devDependencies: { vite: '^8' } }),
      'public/banner.png': 'png',
      'src/out/page.ts': "export const src = '/banner.png';\n",
    });
    const { plan } = await scanAssetsWithReport(dir);
    expect(plan.unused).toEqual([]);
  });

  it('still skips Next.js out/ at the root but scans src/out/', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }),
      'public/a.png': 'png',
      'public/b.png': 'png',
      'out/index.html': '<img src="/a.png">',
      'src/out/page.ts': "export const src = '/b.png';\n",
    });
    const { plan } = await scanAssetsWithReport(dir);
    expect(plan.unused).toEqual(['public/a.png']);
  });
});
