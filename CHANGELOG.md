# Changelog

All notable changes to Volt Fast. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 2.0.0-beta.0

A beta of 2.0.0, published under the npm `beta` tag: install it with `npm install -D @frizzyondabeat/volt-fast@beta`. `npm install` without a tag still gets 1.3.0 until 2.0.0 is released. It is a major version because of the breaking changes below.

Volt Fast now supports twelve frameworks, up from two, and can run unattended in CI.

### Breaking changes

- **Exit codes.** Failures and invalid usage now exit with `2` (was `1`). `1` now means "issues found" in `--check` mode. Update any CI step that tested for `1`.
- **`--yes` no longer installs shadcn/ui** unless you list it in `--tools`. `shadcn init` is an interactive third-party CLI.
- **Unknown `--tools` values are an error** (exit `2`). Before, they were silently dropped.
- **`scan-assets --exclude` adds to the default excluded folders** instead of replacing them, as the README already said.
- **`setup --tools shadcn` is refused for frameworks without official shadcn/ui support** (Vue, Nuxt, Svelte, SvelteKit, Angular, Solid, SolidStart).
- **`test --runner` is checked against what the framework supports.** For example, `--runner jest` on Astro exits `2` and lists the supported runners.

### Added

- **Framework support:** Astro, Vue, Nuxt, Svelte, SvelteKit, Angular, React Router (and Remix v2), Solid and SolidStart, alongside Next.js and Vite (React). Each framework gets:
  - Tailwind CSS 4 wired in the way its official guide does it
  - its own ESLint plugin
  - Prettier plugins for its component files
  - test-runner templates
  - protection for the files it requires by name
  See [docs/frameworks.md](docs/frameworks.md).
- **`volt-fast doctor`** reports what is configured, missing or inconsistent, in plain text or JSON. It is also available to AI agents as the read-only MCP tool `doctor_project`.
- **`--check` and `--json`** on every command, for CI. `--json` writes only JSON to stdout (`schemaVersion: 1`).
- **fix-filenames:**
  - rewrites alias imports (`@/…`, `$lib/…`, `#lib/…`, Nuxt `~/…`) from tsconfig `paths`, package.json `imports` and framework built-ins
  - rewrites imports inside `.astro`, `.vue` and `.svelte` files
  - rewrites Angular `templateUrl`/`styleUrl(s)` paths
- **The generated ESLint filename rule skips framework-required files** (routes, layouts, `+page.svelte`, ...), the same files `fix-filenames` protects.
- **TypeScript 7 guard.** `setup --tools eslint` stops before installing when typescript-eslint does not support the project's TypeScript version. `doctor` reports it as `ESLINT_TS_UNSUPPORTED`.

### Fixed

- `setup --yes` and `test --yes` no longer ask "Continue?" before installing, so they run in CI.
- Next.js projects get Tailwind CSS 4 through `@tailwindcss/postcss`. Existing PostCSS configs are patched safely: arrays of plugins stay arrays, a Tailwind 3 `tailwindcss` entry is replaced, and text inside comments is never matched or edited.
- Generated `vitest.config` files work with function-form Vite configs (`defineConfig(({ mode }) => ...)`), and pass strict type-checking.
- `fix-filenames` protects Next.js special names only where Next looks for them, so `src/components/icon.tsx` is renamed like any other file.
- Generated ESLint configs ignore build output (`dist/`, `.next/`, ...) and no longer need type information.
- The MCP server no longer writes generator log lines to stdout, where they corrupted the JSON-RPC stream.
- `scan-assets` skips only the detected framework's build output, at the project root. Before, every framework's output folder names were skipped everywhere, which could hide the only reference to an image (for example in `src/out/`), so `--fix` would delete it.
- `scan-assets` never reports `favicon.ico` or `apple-touch-icon*.png` at the root of `public/` or `static/` as unused. Browsers request them by convention, with no reference in source, so `--fix` used to delete them.
- `scan-assets --fix` checks each file again right before deleting it. It refuses paths that lead outside the project and symlinks, and keeps files that changed since the scan.

### Known limitations

- typescript-eslint does not support TypeScript 7 yet. ESLint setup is refused on TypeScript 7 projects.
- Under pnpm 11+, packages with build scripts (often `esbuild`) must be approved (`pnpm approve-builds`) before any install, Volt Fast's included.
