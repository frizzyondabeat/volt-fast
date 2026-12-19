import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeAssetScanPlan,
  DEFAULT_ASSET_DIRS,
  DEFAULT_ASSET_EXTENSIONS,
  DEFAULT_ASSET_SOURCE_EXTENSIONS,
  dynamicPatterns,
  gatherAssetUsage,
  referencedNames,
} from '../../src/utils/asset-scan.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.removeSync(dir);
});

async function scan(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-assets-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, file), content);
  const { assets, usage } = await gatherAssetUsage(dir, DEFAULT_ASSET_DIRS, DEFAULT_ASSET_EXTENSIONS, DEFAULT_ASSET_SOURCE_EXTENSIONS);
  return computeAssetScanPlan(assets, usage);
}

describe('referencedNames', () => {
  it('reads whole names only, so old-logo.png does not count as logo.png', () => {
    expect([...referencedNames("<img src='/img/old-logo.png'>", ['png'])]).toEqual(['old-logo.png']);
  });

  it('stops at a query, a quote or a bracket', () => {
    expect([...referencedNames('url(/a/hero.png?v=2) "b@2x.png" ![x](c.svg)', ['png', 'svg'])].sort()).toEqual([
      'b@2x.png',
      'c.svg',
      'hero.png',
    ]);
  });

  it('decodes percent-encoded names', () => {
    expect(referencedNames("src='/space%20name.png'", ['png'])).toContain('space name.png');
  });
});

describe('dynamicPatterns', () => {
  it('reads the static start of template strings and concatenations', () => {
    expect(dynamicPatterns('const a = `/${name}.png`; const b = `/icons/${i}.svg`; const c = "/flags/" + code;', ['png', 'svg'])).toEqual([
      { prefix: '', extension: 'png' },
      { prefix: 'icons/', extension: 'svg' },
      { prefix: 'flags/', extension: null },
    ]);
  });

  it('ignores template strings that are not paths', () => {
    expect(dynamicPatterns('const msg = `Hello ${name}!`; const cls = `btn-${size}`;', ['png'])).toEqual([]);
  });
});

describe('gatherAssetUsage (stress-test regressions)', () => {
  it('keeps root images loaded through a template string (they used to be deleted)', async () => {
    const plan = await scan({
      'public/cat.png': 'x',
      'public/dog.png': 'x',
      'public/icon.svg': 'x',
      'src/pets.ts': 'export const src = (name: string) => `/${name}.png`;',
    });
    expect(plan.unused).toEqual(['public/icon.svg']);
    expect(plan.dynamicMaybe.map((d) => d.asset).sort()).toEqual(['public/cat.png', 'public/dog.png']);
  });

  it('matches URL-encoded references', async () => {
    const plan = await scan({ 'public/space name.png': 'x', 'index.html': '<img src="/space%20name.png">' });
    expect(plan.used).toEqual(['public/space name.png']);
  });

  it('keeps an image referenced in other letter case, for review', async () => {
    const plan = await scan({ 'public/UPPER.PNG': 'x', 'src/a.ts': "export const u = '/upper.png';" });
    expect(plan.unused).toEqual([]);
    expect(plan.dynamicMaybe).toEqual([{ asset: 'public/UPPER.PNG', matchedIn: ['src/a.ts'] }]);
  });

  it('no longer lets a longer name hide an unused image', async () => {
    const plan = await scan({ 'public/logo.png': 'x', 'public/old-logo.png': 'x', 'src/a.ts': "export const l = '/old-logo.png';" });
    expect(plan.unused).toEqual(['public/logo.png']);
  });

  it('does not read lockfiles', async () => {
    const plan = await scan({ 'public/logo.png': 'x', 'package-lock.json': '{"x":"logo.png"}' });
    expect(plan.unused).toEqual(['public/logo.png']);
  });
});
