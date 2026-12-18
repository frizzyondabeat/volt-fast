import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { getFramework } from '../../src/frameworks/index.js';
import { rewriteRelativeSpecifiers } from '../../src/utils/embedded-imports.js';
import {
  aliasesFromPackageImports,
  aliasesFromTsconfig,
  loadImportAliases,
} from '../../src/utils/import-aliases.js';
import { applyRenamePlan } from '../../src/utils/rename-project.js';

const tmpDirs: string[] = [];
function makeProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-alias-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

const root = path.resolve('/project');

describe('alias sources', () => {
  it('reads wildcard tsconfig paths relative to baseUrl, skipping exact entries', () => {
    expect(
      aliasesFromTsconfig(
        { compilerOptions: { baseUrl: './src', paths: { '@/*': ['./*'], '@app': ['./app.ts'], 'ui/*': ['../ui/*'] } } },
        root
      )
    ).toEqual([
      { prefix: '@/', target: path.join(root, 'src') },
      { prefix: 'ui/', target: path.join(root, 'ui') },
    ]);
    expect(aliasesFromTsconfig({}, root)).toEqual([]);
  });

  it('reads wildcard package.json imports (SvelteKit 3 #lib), including conditional targets', () => {
    expect(
      aliasesFromPackageImports(
        { imports: { '#lib': './src/lib/index.js', '#lib/*': './src/lib/*', '#utils/*': { default: './src/utils/*' } } },
        root
      )
    ).toEqual([
      { prefix: '#lib/', target: path.join(root, 'src/lib') },
      { prefix: '#utils/', target: path.join(root, 'src/utils') },
    ]);
  });

  it('adds framework aliases: Nuxt ~ and @ point at app/ when it exists', async () => {
    const dir = makeProject({ 'app/app.vue': '' });
    const aliases = await loadImportAliases(dir, getFramework('nuxt'));
    expect(aliases).toContainEqual({ prefix: '~/', target: path.join(dir, 'app') });
    expect(aliases).toContainEqual({ prefix: '~~/', target: dir });
  });

  it('a tsconfig alias wins over a framework alias with the same prefix', async () => {
    const dir = makeProject({ 'tsconfig.json': '{ "compilerOptions": { "paths": { "$lib/*": ["./lib/*"] } } }' });
    const aliases = await loadImportAliases(dir, getFramework('sveltekit'));
    expect(aliases.filter((a) => a.prefix === '$lib/')).toEqual([{ prefix: '$lib/', target: path.join(dir, 'lib') }]);
  });
});

describe('alias rewriting', () => {
  const renames = new Map([[path.join(root, 'src/lib/MyCard.svelte'), path.join(root, 'src/lib/my-card.svelte')]]);
  const aliases = [
    { prefix: '$lib/', target: path.join(root, 'src/lib') },
    { prefix: '@/', target: path.join(root, 'src') },
  ];

  it('keeps the alias and rewrites only the renamed part', () => {
    const { text } = rewriteRelativeSpecifiers(
      `import A from '$lib/MyCard.svelte';\nimport B from "@/lib/MyCard.svelte";\nimport C from 'svelte';`,
      path.join(root, 'src/routes'),
      renames,
      { aliases }
    );
    expect(text).toBe(`import A from '$lib/my-card.svelte';\nimport B from "@/lib/my-card.svelte";\nimport C from 'svelte';`);
  });

  it('can leave relative specifiers alone (for files ts-morph already handled)', () => {
    const { changed } = rewriteRelativeSpecifiers(`import A from '../lib/MyCard.svelte';`, path.join(root, 'src/routes'), renames, {
      aliases,
      relative: false,
    });
    expect(changed).toBe(false);
  });

  it('rewrites @/ imports in .ts files end to end (regression: they kept the old name)', async () => {
    const dir = makeProject({
      'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] }, "moduleResolution": "bundler", "module": "esnext", "jsx": "react-jsx" } }',
      'src/components/MyCard.tsx': 'export const MyCard = 1;\n',
      'src/app/page.tsx': "import { MyCard } from '@/components/MyCard';\nexport const x = MyCard;\n",
    });
    const result = await applyRenamePlan(
      dir,
      ['src/components/MyCard.tsx', 'src/app/page.tsx'],
      [{ from: 'src/components/MyCard.tsx', to: 'src/components/my-card.tsx' }],
      { dryRun: false, aliases: await loadImportAliases(dir, getFramework('nextjs')) }
    );
    expect(fs.readFileSync(path.join(dir, 'src/app/page.tsx'), 'utf-8')).toContain("from '@/components/my-card'");
    expect(result.applied[0].referencesUpdated).toEqual(['src/app/page.tsx']);
    expect(result.manualCheckNeeded).toEqual([]);
  });

  it('flags an alias import it cannot resolve, extension included (regression: only extensionless ones were caught)', async () => {
    const dir = makeProject({
      'src/lib/MyCard.svelte': '<div />\n',
      'src/routes/page.svelte': `<script>import MyCard from 'unknown-alias/MyCard.svelte';</script>\n`,
    });
    const result = await applyRenamePlan(
      dir,
      ['src/lib/MyCard.svelte', 'src/routes/page.svelte'],
      [{ from: 'src/lib/MyCard.svelte', to: 'src/lib/my-card.svelte' }],
      { dryRun: true }
    );
    expect(result.manualCheckNeeded).toHaveLength(1);
  });
});
