import { UsageError } from '../cli/errors.js';
import { angular } from './angular.js';
import { astro } from './astro.js';
import { generic as genericBase } from './generic.js';
import { nextjs } from './nextjs.js';
import { nuxt } from './nuxt.js';
import type { FrameworkAdapter, TestRunner } from './types.js';
import { BASE_SOURCE_EXTENSIONS } from './types.js';
import { reactRouter } from './react-router.js';
import { solid, solidstart } from './solid.js';
import { svelte, sveltekit } from './svelte.js';
import { vite } from './vite.js';
import { vue } from './vue.js';

/** Known frameworks, most specific first: meta-frameworks before the UI
 * library they build on (a Nuxt project also depends on `vue`), and plain
 * Vite last because almost everything else also uses Vite. */
export const FRAMEWORKS: readonly FrameworkAdapter[] = [
  nextjs,
  angular,
  astro,
  nuxt,
  sveltekit,
  solidstart,
  reactRouter,
  vue,
  svelte,
  solid,
  vite,
];

/** Fallback when no framework matches. With no known framework, it protects
 * every framework's special files instead of risking a broken route. */
export const generic: FrameworkAdapter = {
  ...genericBase,
  isProtectedFile: (posixPath) => FRAMEWORKS.some((fw) => fw.isProtectedFile(posixPath)),
  protectedGlobs: [...new Set(FRAMEWORKS.flatMap((fw) => fw.protectedGlobs))],
};

/** Every framework id, `generic` included. */
export const FRAMEWORK_IDS: readonly [string, ...string[]] = [
  ...FRAMEWORKS.map((fw) => fw.id),
  generic.id,
] as unknown as [string, ...string[]];

export type ProjectSignals = {
  /** Names of the entries at the project root. */
  rootEntries: ReadonlySet<string>;
  /** Every dependency declared in package.json. */
  dependencies: Readonly<Record<string, string>>;
};

/** Pure: the framework a project uses, judged from its root files and
 * declared dependencies. Returns `generic` when nothing matches. */
export function detectFramework(signals: ProjectSignals): FrameworkAdapter {
  return (
    FRAMEWORKS.find(
      (fw) =>
        fw.detect.configFiles.some((file) => signals.rootEntries.has(file)) ||
        fw.detect.dependencies.some((dep) => dep in signals.dependencies)
    ) ?? generic
  );
}

/** The adapter with this id; throws for an unknown id. */
export function getFramework(id: string): FrameworkAdapter {
  if (id === generic.id) return generic;
  const adapter = FRAMEWORKS.find((fw) => fw.id === id);
  if (!adapter) {
    throw new Error(`Unknown framework "${id}". Valid values: ${FRAMEWORK_IDS.join(', ')}`);
  }
  return adapter;
}

/** The framework named in a detected-tools list (as `detectProjectTools`
 * returns, or as an MCP client passes it), `generic` when none is. */
export function resolveFramework(detectedTools: readonly string[]): FrameworkAdapter {
  return FRAMEWORKS.find((fw) => detectedTools.includes(fw.id)) ?? generic;
}

/** File extensions `fix-filenames` and `doctor` scan by default for this
 * framework: the shared ts/tsx/js/jsx/css/scss plus its component files. */
export function sourceExtensionsFor(framework: FrameworkAdapter): string[] {
  return [...new Set([...BASE_SOURCE_EXTENSIONS, ...framework.sourceExtensions])];
}

/** Build output and cache folders of every known framework. They never hold
 * source, so the asset scanner skips them whatever the project uses. */
export const ALL_OUTPUT_DIRS: readonly string[] = [
  ...new Set([...FRAMEWORKS.flatMap((fw) => fw.outputDirs), ...generic.outputDirs]),
];

/** Throws a UsageError when `framework` has no setup for `runner`. */
export function assertRunnerSupported(framework: FrameworkAdapter, runner: TestRunner): void {
  if (!framework.test.runners.includes(runner)) {
    throw new UsageError(
      `${runner} is not supported for ${framework.name}. Supported runners: ${framework.test.runners.join(', ')}.`
    );
  }
}
