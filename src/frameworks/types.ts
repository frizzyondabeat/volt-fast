/**
 * Framework adapters: everything Volt Fast needs to know about one
 * framework, in one place. Commands and generators ask the detected adapter
 * instead of branching on framework names, so supporting a new framework
 * means adding one adapter file (plus tests) and registering it.
 */

export const TEST_RUNNERS = ['vitest', 'jest', 'cypress'] as const;
export type TestRunner = (typeof TEST_RUNNERS)[number];

/** Extensions every framework's source may use. */
export const BASE_SOURCE_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'css', 'scss'];

/** A file to write: [path relative to the project root, contents]. */
export type FileEntry = [string, string];

/** The component library a framework renders with. Drives the shared ESLint
 * rules (React hooks rules only make sense for React, and so on). */
export type UiLibrary = 'react' | 'vue' | 'svelte' | 'angular' | 'solid' | null;

export type EslintContext = {
  hasTs: boolean;
  hasPrettier: boolean;
  /** The project depends on `react` (matters for the generic adapter). */
  hasReact: boolean;
};

/** What a framework adds to a freshly generated eslint.config.mjs. */
export type EslintContribution = {
  /** Packages to install (may carry a version range: `pkg@^1`). */
  packages: string[];
  /** Import lines for eslint.config.mjs. */
  imports: string[];
  /** Config array entries (expressions), in order. */
  entries: string[];
  /** ESLint major to install with these plugins, when it is not the default
   * 9 (a plugin that requires ESLint 10, say). */
  eslintMajor?: 9 | 10;
};

export type TailwindIntegration = {
  /** Candidate CSS entry files, best guess first. The first one that exists
   * is used; when none exists, the first is created. */
  cssCandidates: string[];
  /** Extra packages beyond `tailwindcss` itself. */
  packages: string[];
  /** Patches the framework's own config to load Tailwind (and, where the
   * framework registers global CSS in its config, the CSS entry `cssPath`).
   * Returns the files to write (nothing when already configured or when
   * there is no config). */
  patchConfig?: (projectDir: string, cssPath: string) => Promise<FileEntry[]>;
  /** True when `patchConfig` also registers the CSS entry (Nuxt's `css`
   * option), so the user does not need to import it themselves. */
  registersCss?: boolean;
};

export type TestIntegration = {
  /** Runners this framework supports, the recommended one first. */
  runners: TestRunner[];
  /** Packages to install for `runner`. */
  dependencies: (runner: TestRunner, hasTs: boolean) => string[];
  /** Config and example files for `runner`. */
  files: (runner: TestRunner, hasTs: boolean, projectDir: string) => Promise<FileEntry[]>;
  /** package.json scripts for `runner`, when the framework runs tests through
   * its own CLI. Defaults to the runner's own commands. */
  scripts?: (runner: TestRunner) => Record<string, string> | undefined;
};

export type FrameworkAdapter = {
  /** Stable id, used in detection output, `--json`, and the MCP tools. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** A project uses this framework when any config file exists at its root
   * or any dependency is declared in package.json. Adapters are tried in
   * registry order, most specific first. */
  detect: {
    configFiles: string[];
    dependencies: string[];
    /** When set, the project must also declare at least one of these
     * dependencies (Vite counts as Vite + React only when `react` is there). */
    requiresDependency?: string[];
  };
  /** Shown next to "<name> detected" in `doctor`, to explain what the
   * adapter does and does not cover. */
  note?: string;
  /** True when the framework builds with Vite (and has a vite.config). */
  usesVite: boolean;
  ui: UiLibrary;
  /** Component file extensions beyond ts/tsx/js/jsx/css/scss. */
  sourceExtensions: string[];
  /** Build output and cache folders that never hold source (also ignored
   * by the generated ESLint config). */
  outputDirs: string[];
  /** Extra globs the generated ESLint config ignores (generated files). */
  lintIgnores: string[];
  /** Files whose names the framework requires (routes, special files), so
   * `fix-filenames` must never rename them. Receives a POSIX relative path. */
  isProtectedFile: (posixPath: string) => boolean;
  /** The same files as `isProtectedFile`, as globs: the generated ESLint
   * filename-convention rule skips them. Kept in sync by tests. */
  protectedGlobs: string[];
  /** Import aliases the framework defines without a tsconfig `paths` entry:
   * prefix (ending in `/`) -> directory relative to the project root. Used to
   * rewrite aliased imports when files are renamed. */
  importAliases?: (projectDir: string) => Promise<Record<string, string>>;
  tailwind: TailwindIntegration;
  eslint: (ctx: EslintContext) => EslintContribution;
  /** Prettier plugins (package = plugin name) and parser overrides needed
   * to format the framework's component files. */
  prettier: { plugins: string[]; overrides: { files: string; parser: string }[] };
  test: TestIntegration;
  /** shadcn/ui only supports some frameworks officially. `srcDir` is where
   * the `@/*` alias points when it is not `src/` (React Router's `app/`). */
  shadcn: {
    supported: boolean;
    srcDir?: string;
    /** Supported only when the project depends on `react` (projects with no
     * recognized framework: shadcn/ui is React-only). */
    requiresReact?: boolean;
  };
};
