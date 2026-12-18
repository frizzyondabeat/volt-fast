import consola from 'consola';
import fs from 'fs-extra';
import path from 'path';
import { resolveFramework } from '../frameworks/index.js';
import { resolveTailwindCssPath } from '../utils/find-config.js';
import { formatCode } from '../utils/format.js';
import type { GeneratorOptions } from './types.js';

export async function generateTailwindConfig(
  options: GeneratorOptions
): Promise<[string, string][]> {
  const results: [string, string][] = [];

  const cssPath: string | null | undefined =
    options.settings?.tailwind?.cssPath ||
    (await resolveTailwindCssPath(options.projectDir, options.detectedTools));

  if (cssPath) {
    const tailwindImport = '@import "tailwindcss";';
    const fullCssPath = path.resolve(options.projectDir, cssPath);

    let existingContent: string | null = null;
    try {
      existingContent = await fs.readFile(fullCssPath, 'utf-8');
    } catch {
      // file doesn't exist yet — will be created fresh
    }

    if (existingContent?.includes(tailwindImport)) {
      consola.info(
        `Tailwind import already present in ${cssPath}, skipping CSS write.`
      );
    } else if (existingContent) {
      results.push([cssPath, `${tailwindImport}\n\n${existingContent}`]);
    } else {
      results.push([cssPath, await formatCode(`${tailwindImport}\n`, 'css')]);
      if (!resolveFramework(options.detectedTools).tailwind.registersCss) consola.info(
        `${cssPath} will be created. Import it from your root layout or entry file so Tailwind's styles load.`
      );
    }
  }

  // Load Tailwind through the framework's own config (vite.config plugin,
  // PostCSS config, ...), when the framework needs that.
  const framework = resolveFramework(options.detectedTools);
  if (framework.tailwind.patchConfig) {
    results.push(...(await framework.tailwind.patchConfig(options.projectDir, cssPath ?? '')));
  }

  return results;
}
