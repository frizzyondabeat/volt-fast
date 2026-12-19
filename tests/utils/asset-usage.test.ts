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

describe('referencedNames (review regressions)', () => {
  it('keeps Unicode letters and spaces in names', () => {
    expect(referencedNames('<img src="/café.png"> <img src="/space name.png">', ['png'])).toEqual(
      new Set(['café.png', 'space name.png', 'name.png'])
    );
  });

  it('indexes a name inside prose, and the run around it', () => {
    expect(referencedNames('see the logo.png file.', ['png'])).toContain('logo.png');
  });

  it('matches the whole filename, not an extension in the middle', () => {
    expect([...referencedNames('<img src="/hero.png.webp"> "cafe.png-extra.svg"', ['png', 'webp', 'svg'])]).toEqual([
      'hero.png.webp',
      'cafe.png-extra.svg',
    ]);
  });

  it('keeps leading dots that belong to the name, and drops ./ and ../', () => {
    expect([...referencedNames('<img src="/.logo.png"> import a from "../a.png"; import b from "./b.png"', ['png'])]).toEqual([
      '.logo.png',
      'a.png',
      'b.png',
    ]);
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

  it('records a concatenation that starts a filename, with its extension', () => {
    expect(dynamicPatterns("const src = '/icons/logo-' + n + '.png';", ['png'])).toEqual([
      { prefix: 'icons/logo-', extension: 'png' },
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

  it('keeps every asset a reviewer flagged as wrongly unused', async () => {
    const plan = await scan({
      'public/café.png': 'x',
      'public/space name.png': 'x',
      'public/hero.png.webp': 'x',
      'public/.logo.png': 'x',
      'public/icons/logo-1.png': 'x',
      'index.html': '<img src="/café.png"><img src="/space name.png"><img src="/hero.png.webp"><img src="/.logo.png">',
      'src/icons.js': "export const icon = (n) => '/icons/logo-' + n + '.png';",
    });
    expect(plan.unused).toEqual([]);
    expect(plan.dynamicMaybe.map((d) => d.asset)).toEqual(['public/icons/logo-1.png']);
  });

  it('does not read lockfiles', async () => {
    const plan = await scan({ 'public/logo.png': 'x', 'package-lock.json': '{"x":"logo.png"}' });
    expect(plan.unused).toEqual(['public/logo.png']);
  });
});
