import fs from 'fs-extra';
import path from 'path';
import consola from 'consola';
import { resolveFramework } from '../frameworks/index.js';
import { findExistingConfig } from '../utils/find-config.js';
import { formatCode } from '../utils/format.js';
import type { GeneratorOptions } from './types.js';

/** Every file Prettier 3 reads its config from (besides `package.json`'s
 * "prettier" key). Writing a second config would be silently ignored. */
export const PRETTIER_CONFIG_FILES = [
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yaml',
  '.prettierrc.yml',
  '.prettierrc.json5',
  '.prettierrc.toml',
  '.prettierrc.js',
  '.prettierrc.mjs',
  '.prettierrc.cjs',
  '.prettierrc.ts',
  '.prettierrc.mts',
  '.prettierrc.cts',
  'prettier.config.js',
  'prettier.config.mjs',
  'prettier.config.cjs',
  'prettier.config.ts',
  'prettier.config.mts',
  'prettier.config.cts',
];

/** Whether package.json sets `key` to a value Prettier would use: it
 * ignores a null or empty one. */
async function packageJsonHasKey(projectDir: string, key: string): Promise<boolean> {
  try {
    const pkg = await fs.readJSON(path.join(projectDir, 'package.json'));
    return pkg !== null && typeof pkg === 'object' && Boolean(pkg[key]);
  } catch {
    return false;
  }
}

export async function generatePrettierConfig(
  options: GeneratorOptions
): Promise<[string, string][]> {
  const { enabledTools, detectedTools, projectDir } = options;

  const existing =
    (await findExistingConfig(projectDir, PRETTIER_CONFIG_FILES)) ??
    ((await packageJsonHasKey(projectDir, 'prettier')) ? 'package.json "prettier"' : null);

  if (existing) {
    consola.info(
      `Prettier config already exists (${existing}), skipping generation.`
    );
    return [];
  }

  const framework = resolveFramework(detectedTools);
  const plugins: string[] = ['@trivago/prettier-plugin-sort-imports', ...framework.prettier.plugins];
  // prettier-plugin-tailwindcss must be the last plugin.
  if (enabledTools.includes('tailwind') || detectedTools.includes('tailwind')) {
    plugins.push('prettier-plugin-tailwindcss');
  }
  const overrides = framework.prettier.overrides.length > 0
    ? `overrides: [${framework.prettier.overrides
        .map(({ files, parser }) => `{ files: "${files}", options: { parser: "${parser}" } }`)
        .join(', ')}],`
    : '';

  const configContent: string = await formatCode(`
    /** @type {import("prettier").Config} */
    const config = {
      useTabs: false,
      singleQuote: true,
      trailingComma: "es5",
      bracketSpacing: true,
      bracketSameLine: false,
      printWidth: 80,
      tabWidth: 2,
      plugins: [
        ${plugins.map((p) => `"${p}"`).join(', ')}
      ],
      ${overrides}
    };

    export default config;
  `);

  return [['prettier.config.mjs', configContent]];
}
