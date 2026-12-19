import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { generatePrettierConfig } from '../../src/generators/prettier.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.removeSync(dir);
});

function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-prettier-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, file), content);
  return dir;
}

const generate = (projectDir: string) =>
  generatePrettierConfig({ enabledTools: ['prettier'], detectedTools: [], settings: {}, packageManager: 'npm', projectDir });

describe('generatePrettierConfig', () => {
  it('uses bracketSameLine, not jsxBracketSameLine (removed in Prettier 3)', async () => {
    const [[, content]] = await generate(project({ 'package.json': '{}' }));
    expect(content).toContain('bracketSameLine: false');
    expect(content).not.toContain('jsxBracketSameLine');
  });

  it.each(['.prettierrc.json5', '.prettierrc.toml', 'prettier.config.mts', '.prettierrc.cts'])(
    'keeps an existing %s instead of writing a second config Prettier would ignore',
    async (name) => {
      expect(await generate(project({ 'package.json': '{}', [name]: '' }))).toEqual([]);
    }
  );

  it('ignores a null "prettier" key, as Prettier does', async () => {
    const files = await generate(project({ 'package.json': JSON.stringify({ prettier: null }) }));
    expect(files.map(([name]) => name)).toEqual(['prettier.config.mjs']);
  });

  it('keeps a "prettier" key in package.json', async () => {
    expect(await generate(project({ 'package.json': JSON.stringify({ prettier: { semi: false } }) }))).toEqual([]);
  });
});
