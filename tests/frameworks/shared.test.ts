import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDoctor } from '../../src/diagnostics/doctor.js';
import {
  addImportLine,
  injectVitePlugin,
  patchPostcssForTailwind,
  patchViteConfigForTailwind,
  stem,
} from '../../src/frameworks/shared.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-shared-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

describe('patchPostcssForTailwind', () => {
  it('creates postcss.config.mjs when the project has no PostCSS config', async () => {
    const [[file, content]] = await patchPostcssForTailwind(makeProject({}));
    expect(file).toBe('postcss.config.mjs');
    expect(content).toContain("'@tailwindcss/postcss': {}");
    expect(content).toContain('export default config');
  });

  it('can create .postcssrc.json instead (Angular reads that)', async () => {
    const [[file, content]] = await patchPostcssForTailwind(makeProject({}), '.postcssrc.json');
    expect(file).toBe('.postcssrc.json');
    expect(JSON.parse(content)).toEqual({ plugins: { '@tailwindcss/postcss': {} } });
  });

  it('adds the plugin to an existing object-style plugins block', async () => {
    const dir = makeProject({ 'postcss.config.mjs': 'export default {\n  plugins: { autoprefixer: {} },\n};\n' });
    const [[file, content]] = await patchPostcssForTailwind(dir);
    expect(file).toBe('postcss.config.mjs');
    expect(content).toMatch(/plugins: \{\n {4}'@tailwindcss\/postcss': \{\}, autoprefixer/);
  });

  it('keeps JSON valid when the existing plugins object is empty', async () => {
    const dir = makeProject({ '.postcssrc.json': '{ "plugins": {} }' });
    const [[, content]] = await patchPostcssForTailwind(dir);
    expect(JSON.parse(content).plugins).toEqual({ '@tailwindcss/postcss': {} });
  });

  it('does nothing when the plugin is already configured', async () => {
    const dir = makeProject({ 'postcss.config.js': "module.exports = { plugins: { '@tailwindcss/postcss': {} } };" });
    expect(await patchPostcssForTailwind(dir)).toEqual([]);
  });

  it('leaves an array-style config alone instead of guessing', async () => {
    const dir = makeProject({ 'postcss.config.js': 'module.exports = { plugins: [require("autoprefixer")] };' });
    expect(await patchPostcssForTailwind(dir)).toEqual([]);
  });
});

describe('vite plugin injection', () => {
  it('returns null when the config has no plugins array', () => {
    expect(injectVitePlugin('export default {}', 'x', 'x-plugin', 'x()')).toBeNull();
  });

  it('does not duplicate an import that already exists', () => {
    const source = "import x from 'x-plugin';\nexport default { plugins: [] };";
    expect(injectVitePlugin(source, 'x', 'x-plugin', 'x()')).toBe(
      "import x from 'x-plugin';\nexport default { plugins: [x(), ] };"
    );
  });

  it('skips a vite.config without a plugins array rather than adding a dead import', async () => {
    const dir = makeProject({ 'vite.config.ts': 'export default {}' });
    expect(await patchViteConfigForTailwind(dir)).toEqual([]);
  });
});

describe('stem', () => {
  it.each([
    ['src/app/page.tsx', 'page'],
    ['src/routes/[slug].astro', '[slug]'],
    ['src/routes/+page.svelte', '+page'],
    ['.eslintrc.js', '.eslintrc.js'],
    ['README', 'README'],
  ])('%s -> %s', (input, expected) => {
    expect(stem(input)).toBe(expected);
  });
});

describe('doctor: Tailwind integration', () => {
  it('warns when a Tailwind 4 Next.js project lacks @tailwindcss/postcss', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({ dependencies: { next: '16.0.0' }, devDependencies: { tailwindcss: '^4.1.0' } }),
    });
    const report = await runDoctor(dir, {});
    expect(report.issues.map((f) => f.code)).toContain('TAILWIND_INTEGRATION_MISSING');
  });

  it('passes once the integration package is declared', async () => {
    const dir = makeProject({
      'package.json': JSON.stringify({
        dependencies: { next: '16.0.0' },
        devDependencies: { tailwindcss: '^4.1.0', '@tailwindcss/postcss': '^4.1.0' },
      }),
    });
    const report = await runDoctor(dir, {});
    expect(report.passed.map((f) => f.code)).toContain('TAILWIND_OK');
  });
});

describe('addImportLine', () => {
  it('goes after the last import', () => {
    expect(addImportLine("import a from 'a';\nimport b from 'b';\n\nexport default {};", "import c from 'c';")).toBe(
      "import a from 'a';\nimport b from 'b';\nimport c from 'c';\n\nexport default {};"
    );
  });

  it('keeps leading directives such as // @ts-check first when there is no import', () => {
    expect(addImportLine('// @ts-check\nexport default {};', "import c from 'c';")).toBe(
      "// @ts-check\nimport c from 'c';\nexport default {};"
    );
  });
});
