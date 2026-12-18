/** fix-filenames on framework projects: component files are renamed with
 * their imports rewritten, and route/special files are never renamed. */
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanFilenames } from '../../src/commands/filename-plan.js';
import { applyRenamePlan } from '../../src/utils/rename-project.js';

const tmpDirs: string[] = [];
function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-fw-rename-'));
  tmpDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, rel), content);
  return dir;
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});
const read = (dir: string, rel: string) => fs.readFileSync(path.join(dir, rel), 'utf-8');

async function fix(dir: string) {
  const { files, plan, framework } = await scanFilenames(dir, 'KEBAB_CASE');
  const result = await applyRenamePlan(dir, files, plan.renames, { dryRun: false });
  return { plan, result, framework };
}

describe('Astro', () => {
  const astroProject = () =>
    project({
      'package.json': JSON.stringify({ dependencies: { astro: '^7.0.0' } }),
      'astro.config.mjs': 'export default {}',
      'src/pages/index.astro': `---\nimport MyCard from '../components/MyCard.astro';\nimport { formatDate } from '../lib/FormatDate';\n---\n<MyCard date={formatDate()} />\n`,
      'src/pages/AboutUs.astro': '<h1>About</h1>\n',
      'src/pages/blog/[slug].astro': '---\n---\n',
      'src/components/MyCard.astro': `---\nimport { formatDate } from '../lib/FormatDate.ts';\n---\n<div />\n`,
      'src/components/[Id].astro': '<div />\n',
      'src/lib/FormatDate.ts': 'export const formatDate = () => "";\n',
      'src/env.d.ts': '/// <reference types="astro/client" />\n',
    });

  it('renames .astro and .ts files and rewrites imports inside .astro files', async () => {
    const dir = astroProject();
    const { plan, framework } = await fix(dir);
    expect(framework.id).toBe('astro');
    expect(plan.renames.map((r) => r.from).sort()).toEqual([
      'src/components/MyCard.astro',
      'src/lib/FormatDate.ts',
    ]);
    expect(fs.existsSync(path.join(dir, 'src/components/my-card.astro'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'src/lib/format-date.ts'))).toBe(true);
    expect(read(dir, 'src/pages/index.astro')).toContain(`import MyCard from '../components/my-card.astro';`);
    expect(read(dir, 'src/pages/index.astro')).toContain(`from '../lib/format-date';`);
    // The renamed component keeps the rewrite of its own import.
    expect(read(dir, 'src/components/my-card.astro')).toContain(`from '../lib/format-date.ts';`);
  });

  it('never renames routes (their file name is the URL) or dynamic [param] files', async () => {
    const dir = astroProject();
    await fix(dir);
    for (const kept of ['src/pages/AboutUs.astro', 'src/pages/blog/[slug].astro', 'src/components/[Id].astro', 'src/env.d.ts']) {
      expect(fs.existsSync(path.join(dir, kept)), kept).toBe(true);
    }
  });
});

describe('Next.js', () => {
  it('never renames Pages Router files, whose names are URLs', async () => {
    const dir = project({
      'package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }),
      'src/pages/AboutUs.tsx': 'export default function A() { return null; }\n',
      'pages/api/GetUser.ts': 'export default function h() {}\n',
      'src/components/MyButton.tsx': 'export const B = 1;\n',
    });
    const { plan } = await fix(dir);
    expect(plan.renames.map((r) => r.from)).toEqual(['src/components/MyButton.tsx']);
  });
});
