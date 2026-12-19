<p align="center">
  <img src="https://res.cloudinary.com/dhu3lcuny/image/upload/v1774426075/voltfast-logo-big_v9e8ir.png" alt="Volt Fast logo" width="420" />
</p>

<!-- <h1 align="center">@frizzyondabeat/volt-fast</h1> -->

<h3 align="center">
  A fast interactive CLI to scaffold frontend tooling and starter config files into an existing project.
</h3>

<p align="center">
  <a href="https://voltfast.vercel.app">Website</a>
  •
   <a href="https://voltfast.vercel.app/docs">Documentation</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@frizzyondabeat/volt-fast">
    <img src="https://img.shields.io/npm/v/@frizzyondabeat/volt-fast?style=flat-square" alt="npm version" />
  </a>
  <a href="https://www.npmjs.com/package/@frizzyondabeat/volt-fast">
    <img src="https://img.shields.io/npm/dm/@frizzyondabeat/volt-fast?style=flat-square" alt="npm downloads" />
  </a>
  <img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen?style=flat-square" alt="node >=18" />
  <img src="https://img.shields.io/badge/license-ISC-blue?style=flat-square" alt="license ISC" />
</p>

## Table of Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [Commands](#commands)
  - [setup](#volt-fast-setup-projectdir)
  - [test](#volt-fast-test-projectdir)
  - [fix-filenames](#volt-fast-fix-filenames-projectdir)
  - [scan-assets](#volt-fast-scan-assets-projectdir)
  - [doctor](#volt-fast-doctor-projectdir)
- [CI usage: `--yes`, `--check`, and exit codes](#ci-usage---yes---check-and-exit-codes)
- [JSON output](#json-output)
- [What It Generates](#what-it-generates)
- [Flags](#flags)
- [MCP server](#mcp-server)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Features

- Detects your framework and adapts every command to it: Next.js, Vite (React), Astro, Vue, Nuxt, Svelte, SvelteKit, Angular, React Router (and Remix v2), Solid and SolidStart (see [supported frameworks](docs/frameworks.md)). Other frameworks get a safe, framework-neutral setup ([details](docs/frameworks.md#frameworks-volt-fast-does-not-know))
- Installs selected tooling dependencies using your detected package manager
- Generates ready-to-use config files for:
  - Tailwind CSS
  - Prettier
  - ESLint (v9 flat config)
  - Husky git hooks (pre-commit, pre-push, commit-msg)
  - Commitlint
- Optionally initializes Shadcn UI with alias configuration, on frameworks shadcn/ui officially supports
- Scaffolds a test runner (Vitest, Jest or Cypress, as the framework supports) following the official framework guides
- Finds static assets (images, fonts) under `public`/`static`/`assets` that no source file references, and can delete them with `--fix`
- `doctor`: a read-only health report of what is configured, missing, or inconsistent
- Non-interactive `--yes` mode for CI pipelines: never prompts, defaults to the current directory
- `--check` on every command: read-only validation that exits `1` when issues are found
- `--json` machine-readable reports with a stable, documented schema
- Strict flag validation: unknown or duplicate values fail before anything changes
- `--dry-run` mode to preview all changes before writing

## Requirements

- Node.js 18+ (Node.js 22 recommended)
- npm, pnpm, yarn, or bun

## Quick Start

Run without global install:

```bash
pnpx @frizzyondabeat/volt-fast setup
```

You can also use:

```bash
npx @frizzyondabeat/volt-fast setup
```

Or install globally:

```bash
npm i -g @frizzyondabeat/volt-fast
volt-fast setup
```

## Commands

### `volt-fast setup [projectdir]`

Installs and configures frontend tooling into an existing project.

- `projectdir` is optional — if omitted, the CLI prompts for the target directory (with `--yes` or `--check` it uses the current directory)
- Prompts you to select from: Tailwind CSS, ESLint, Prettier, Husky, Commitlint, Shadcn UI (pass `--tools` to skip the prompt)
- `--yes` without `--tools` enables everything **except Shadcn UI**: `shadcn init` is an interactive third-party CLI, so it is opt-in (`--tools eslint,prettier,shadcn`). When requested with `--yes`, it runs as `shadcn init --yes --defaults` with stdin closed
- Detects your package manager and installs all required dependencies
- Writes config files based on your selections and detected framework ([what changes per framework](docs/frameworks.md))
- Stops before installing anything (exit `2`) when finishing would leave the project broken:
  - no `package.json`, or one that is not valid JSON
  - ESLint on TypeScript 7+, which typescript-eslint does not support yet
  - ESLint over a legacy `.eslintrc*` (or `eslintConfig` in `package.json`): ESLint 9 ignores it, so your lint would stop working. Migrate first with `npx @eslint/migrate-config .eslintrc.json`
  - Tailwind CSS over Tailwind 3: upgrade first with `npx @tailwindcss/upgrade`
- Safe to run again: a second run leaves a project it already set up unchanged

**Flow:**

1. Choose target project directory
2. Select tools to configure
3. For Husky: choose which hooks to enable (pre-commit lint and format of staged files, tests, pre-push build, commitlint)
4. For Tailwind: optionally specify the CSS entry file path
5. Choose a filename convention (kebab-case, camelCase, PascalCase) — only asked when ESLint is selected
6. React projects only: optionally copy a set of custom React hooks (`useDebounce`, `useMediaQuery`, ...) into `hooks/`. Not asked with `--yes`, or for Vue, Svelte, Angular, Solid and other non-React projects
7. CLI installs packages and writes all config files
8. For Shadcn: patches `tsconfig.json` paths + `vite.config`, then runs `shadcn@latest init`
9. If a filename convention was chosen, the CLI also scans the project's existing source files and applies it (same rename + import-rewrite as [`fix-filenames`](#volt-fast-fix-filenames-projectdir)) — respects `--dry-run`

**`setup --check`** reports, without changing anything, what `setup` would do for the selected tools (`--tools`, or the `--yes` defaults): dependencies missing from `package.json` and config files that would be created are issues (exit `1`). Filenames that would be renamed are also issues. A config file that exists but differs from what `setup` would generate is reported as `info` only, because teams customize their configs.

```bash
volt-fast setup ./my-app --check --tools eslint,prettier,husky
```

---

### `volt-fast test [projectdir]`

Scaffolds a test runner into an existing project, following the official framework guides.

- `projectdir` is optional — if omitted, the CLI prompts for the target directory
- Auto-detects your framework (see [supported frameworks](docs/frameworks.md); falls back to a generic Node setup)
- Prompts you to choose Vitest, Jest, or Cypress (or pass `--runner`; `--yes` uses the framework's recommended runner, Vitest everywhere today). Only runners the framework supports are offered; e.g. Astro has no Jest setup, so `--runner jest` exits `2`
- `--check` reports whether a test runner is installed, configured, and wired to a `test` script
- Aborts without overwriting if a runner config already exists

**What it sets up by framework and runner:**

| Framework | Runner  | Config written              |
|-----------|---------|-----------------------------|
| Next.js   | Vitest  | `vitest.config.ts`          |
| Next.js   | Jest    | `jest.config.ts` + `jest.setup.ts` |
| Vite      | Vitest  | `vitest.config.ts`          |
| Vite      | Jest    | `jest.config.ts` + `jest.setup.ts` |
| Angular   | Vitest  | `ng test` through the `@angular/build:unit-test` builder (Karma projects are switched to it) |
| Angular   | Cypress | `cypress.config.ts` (E2E against `localhost:4200`) |
| Astro     | Vitest  | `vitest.config.mts` (Astro's `getViteConfig`) |
| Astro     | Cypress | `cypress.config.ts` (E2E against `localhost:4321`) |
| Vue       | Vitest  | `vitest.config.ts` (merged into `vite.config`, `@vue/test-utils`) |
| Vue       | Cypress | `cypress.config.ts` (Vue component testing) |
| Nuxt      | Vitest  | `vitest.config.mts` (`@nuxt/test-utils`, Nuxt environment) |
| Nuxt      | Cypress | `cypress.config.ts` (E2E against `localhost:3000`) |
| SvelteKit | Vitest  | `vitest.config.ts` (merged into `vite.config`, `@testing-library/svelte`) |
| SvelteKit | Cypress | `cypress.config.ts` (E2E against `localhost:5173`) |
| Svelte    | Vitest  | `vitest.config.ts` (merged into `vite.config`, `@testing-library/svelte`) |
| Svelte    | Cypress | `cypress.config.ts` (Svelte component testing) |
| React Router | Vitest | `vitest.config.ts` (standalone, without the React Router plugin) |
| React Router | Cypress | `cypress.config.ts` (E2E against `localhost:5173`) |
| SolidStart / Solid | Vitest | `vitest.config.ts` (`vite-plugin-solid`, `@solidjs/testing-library`) |
| SolidStart / Solid | Cypress | `cypress.config.ts` (E2E against `localhost:3000`) |
| Generic   | Vitest  | `vitest.config.ts`          |
| Generic   | Jest    | `jest.config.ts` + `jest.setup.ts` |

It also writes an example test and adds test scripts to `package.json` (`test`, `test:run` and `test:coverage` for Vitest; for Angular they call `ng test`). A framework only offers the runners it supports: passing another one with `--runner` exits with code 2.

**Flow:**

1. Choose target project directory
2. CLI detects framework automatically
3. Choose a test runner the framework supports (`--yes` picks the recommended one)
4. CLI installs all required dependencies
5. Config file, optional setup file, and example test are written
6. `package.json` scripts are updated

### `volt-fast fix-filenames [projectdir]`

Scans a project's source files, renames any that don't match a chosen naming convention, and rewrites the imports/requires elsewhere in the codebase that reference them — so the project still builds after the rename.

- `projectdir` is optional — if omitted, the CLI prompts for the target directory
- Scans `.ts`, `.tsx`, `.js`, `.jsx`, `.css`, `.scss` files by default, plus your framework's component files (`.astro`, `.vue`, `.svelte`, Angular `.html` templates); override with `--include`
- Never renames files whose name the framework depends on: routes (Next.js `pages/`, Astro `src/pages/`, Nuxt `pages/`, SvelteKit `+page.svelte`, React Router `app/routes/`, SolidStart `src/routes/`), special files (`page.tsx`, `layout.tsx`, `middleware.ts`, `hooks.server.ts`, ...) and dynamic `[param]` files. See [supported frameworks](docs/frameworks.md)
- Respects the target project's `.gitignore` (including nested ones), plus always skips `node_modules` and `.git`
- Rewrites every reference to a renamed file: imports and re-exports, dynamic `import()`, `require()` and `require.resolve()`, test mocks (`vi.mock`, `jest.mock`, `vi.importActual`, ...), explicit relative paths such as `new URL('./logo.css', import.meta.url)`, and paths in `index.html`, `package.json`, `tsconfig*.json` and `angular.json`
- Each reference keeps its style: no extension, an explicit `.tsx`, `.js` for a `.ts` file (TypeScript's NodeNext resolution), or a query such as `?raw`
- Renames are reported and skipped, never partially applied, when two files would get the same name (`MyComponent.tsx` and `my-component.tsx`) or the same import path (`MyButton.tsx` renamed next to an existing `my-button.ts` would make `./my-button` ambiguous)
- Renames that only change letter case (`App.tsx` → `app.tsx`) are recorded in git, which does not notice them on macOS and Windows
- Warns before renaming when the project has uncommitted changes, or is not a git repository, since the renames could not then be reviewed or undone on their own
- `.css`/`.scss` files are renamed and their referencing `import './old-name.css'` specifiers are rewritten too
- Imports inside component files (`.astro` frontmatter, `.vue`/`.svelte` `<script>` blocks, `<style>` `@import`s) are rewritten as well, since TypeScript cannot parse those files
- Angular `templateUrl`/`styleUrl`/`styleUrls` paths are rewritten when their template or stylesheet is renamed
- Alias imports (`@/components/MyCard`, `$lib/...`, `#lib/...`, Nuxt `~/...`) are rewritten and keep their alias. Aliases come from tsconfig `paths`, package.json `imports`, and the framework's built-in aliases

**Flow:**

1. Choose target project directory
2. Choose a naming convention (kebab-case, PascalCase, camelCase, snake_case) or pass `--convention`
3. CLI scans and prints the rename plan (renames, conflicts)
4. Confirm to apply (skipped with `--yes`)
5. Files are renamed and referencing imports are rewritten

```bash
# Preview only — nothing is written
volt-fast fix-filenames ./my-app --convention kebab-case --dry-run

# Apply non-interactively
volt-fast fix-filenames ./my-app --convention kebab-case --yes

# CI: fail (exit 1) if any file breaks the convention
volt-fast fix-filenames ./my-app --convention kebab-case --check
```

**Known limitation:** an alias defined only in a bundler config (a Vite `resolve.alias` with no matching tsconfig `paths` entry, for example) can't be resolved, so imports through it aren't rewritten. The CLI lists any file that still references an old name so you can check it by hand. Run with `--dry-run` first on anything you care about.

### `volt-fast scan-assets [projectdir]`

Scans a project for static assets (images, fonts) that no source file references, and optionally deletes them. Complements import-graph tools like [knip](https://knip.dev)/depcheck/ts-prune — those only follow `import`/`require`, but asset paths are usually plain strings (`<img src="/logos/x.png">`, CSS `url(...)`, Next.js `metadata.icons`), which import graphs never see.

- `projectdir` is optional — if omitted, the CLI prompts for the target directory
- Scans `public`, `static`, and `assets` directories by default (override with `--dir`), for common image/font extensions (override with `--include`)
- Always skips `node_modules`, `.git`, `.next`, `dist`, `build`, `.graphify`, and the detected framework's own build output at the project root (for Next.js, `out/`). Extend with `--exclude`
- Treats `favicon.ico` and `apple-touch-icon*.png` at the root of `public/`/`static/` as used: browsers request them by URL convention
- Reports each asset in one of four buckets:
  - **used** — its filename appears in source as a whole name (`old-logo.png` does not count for `logo.png`), including URL-encoded (`space%20name.png`) and with a query (`hero.png?v=2`)
  - **source original** — not referenced itself, but a same-name derivative (e.g. `logo.png` next to a referenced `logo.webp`) is — kept as a build input, not flagged
  - **dynamic — needs manual review** — not referenced directly, but it may be: a source file builds a path that could produce its URL (`` `/${name}.png` ``, `` `/icons/${i}.svg` ``, `'/flags/' + code`), names its folder in a template literal or `.replace()`, or names it in other letter case (which breaks on case-sensitive servers) — never auto-resolved or deleted
  - **unused** — no evidence of use anywhere; the only bucket `--fix` deletes
- Default mode is report-only — nothing is deleted unless you pass `--fix`, and `--fix` always asks for confirmation unless `--yes`

**Flow:**

1. Choose target project directory
2. CLI scans and prints the used/source-original/dynamic/unused breakdown
3. Without `--fix`: stop here — report only
4. With `--fix`: confirm to delete the unused assets (skipped with `--yes`)

```bash
# Report only — nothing is deleted
volt-fast scan-assets ./my-app

# Delete unused assets non-interactively
volt-fast scan-assets ./my-app --fix --yes

# CI: fail (exit 1) if any asset is unused
volt-fast scan-assets ./my-app --check
```

**Deletion safety.** Before each file is deleted, `--fix` checks it again:

- The path must be relative and inside the project. Absolute paths, `..` segments, and symlinked directories that lead outside are refused.
- It must be a regular file. Symlinks and directories are refused, so a link's target is never touched.
- It must be unchanged since the scan. A file whose size or modification time changed after the scan is kept and reported. A file that disappeared is reported as already gone.

`--dir` and `--exclude` only accept paths relative to the project, without `..`. `--exclude` adds to the default excludes; it does not replace them.

**Known limitation:** matching is by filename only, not full path — two different assets that happen to share a name in different directories are indistinguishable to the scanner and will both be reported as used if either one is referenced. Always review the report before running `--fix`.

### `volt-fast doctor [projectdir]`

Inspects a project and reports what is configured, missing, or inconsistent. It is read-only: it never writes, installs, renames, or deletes anything, and it never prompts. `projectdir` defaults to the current directory.

```bash
volt-fast doctor ./my-app
volt-fast doctor ./my-app --json
volt-fast doctor ./my-app --convention kebab-case
```

```text
WARN   14 asset(s) appear unused.
       fix: volt-fast scan-assets . (review, then --fix)
WARN   .husky/pre-commit runs "lint", which is not a package.json script. (.husky/pre-commit)
WARN   3 file(s) violate the KEBAB_CASE filename convention.
INFO   Prettier is not configured.
PASS   TypeScript configuration detected (tsconfig.json)

Issues found. 0 error(s), 3 warning(s), 1 info, 1 passed
```

| Area | What it checks |
|------|----------------|
| `package.json` | present and valid JSON |
| Framework | which [supported framework](docs/frameworks.md) the project uses; config present without its dependency |
| Package manager | lockfiles from several managers; `packageManager` field disagreeing with the lockfile; no lockfile |
| TypeScript | `tsconfig.json` parses (comments and trailing commas allowed); `typescript` installed |
| ESLint | config present without `eslint`; several configs; legacy `.eslintrc*` on ESLint 9+; missing `lint` script; typescript-eslint on TypeScript 7+ (unsupported) |
| Prettier | config present without `prettier`; several configs |
| Tailwind CSS | config present without `tailwindcss`; Tailwind 3 without a config; Tailwind 4 without the framework's integration package (`@tailwindcss/vite`, `@tailwindcss/postcss`, ...) |
| Test runner | Vitest, Jest, Cypress, Playwright: config without dependency, missing or placeholder `test` script |
| Husky | `.husky` without `husky` or vice versa; missing `prepare` script; hooks calling scripts that do not exist; `commitlint` hook without `@commitlint/cli` |
| Dependencies | package in both `dependencies` and `devDependencies`; declared but not installed |
| Filenames | files violating the convention from `--convention`, or the one in your `eslint.config` (`eslint-plugin-check-file`) |
| Assets | unused static assets (same engine as `scan-assets`) |

Each finding has a stable `code` (for example `HUSKY_HOOK_SCRIPT_MISSING`), a `severity`, a `message`, and optionally a `file` and a `fix`. Severities:

- `error`: something is broken. It counts as an issue.
- `warn`: something is missing or inconsistent. It counts as an issue.
- `info`: worth knowing, but not counted.
- `pass`: a healthy check.

`doctor` exits `1` when there is any `error` or `warn` finding.

## CI usage: `--yes`, `--check`, and exit codes

Every command exits with:

| Code | Meaning |
|------|---------|
| `0` | Success; in `--check` mode, no issues found |
| `1` | Issues found (only `--check`, `--json`, and `doctor` return this) |
| `2` | Invalid usage (unknown flag, bad value, missing directory) or an execution failure |

Behavior in CI and other non-interactive environments:

- **`--yes` never prompts.** Missing values fall back to documented defaults, and the project directory defaults to the current directory.
- **A missing `--yes` fails instead of hanging.** Without `--yes`, a prompt that cannot be shown (stdin is not a terminal) stops the command with exit code `2` and a message naming the missing input.
- **Flags are validated before anything changes.** Unknown values in `--tools`, `--include`, `--dir`, `--exclude`, `--convention`, or `--runner` fail with exit `2` and list the valid values. Duplicate entries and empty entries fail the same way.
- **Contradictory flags are rejected.** `--check` and `--json` are read-only, so combining either with `--fix` or `--dry-run` is an error.
- **`--check` is read-only.** It never writes files, installs packages, renames files, or deletes assets.

```yaml
# .github/workflows/quality.yml (excerpt)
- run: npx @frizzyondabeat/volt-fast doctor
- run: npx @frizzyondabeat/volt-fast fix-filenames --check --convention kebab-case
- run: npx @frizzyondabeat/volt-fast scan-assets --check
```

## JSON output

`--json` is available on `doctor`, and on `setup`, `test`, `fix-filenames`, and `scan-assets`, where it implies `--check`. Only the JSON document is written to stdout. Logs, progress, and the banner go to stderr, so `volt-fast doctor --json > report.json` is safe.

```json
{
  "schemaVersion": 1,
  "command": "scan-assets",
  "projectDir": "/abs/path/to/project",
  "ok": false,
  "exitCode": 1,
  "issues": [
    {
      "code": "ASSET_UNUSED",
      "severity": "warn",
      "message": "Not referenced anywhere in source",
      "file": "public/old-banner.png"
    }
  ],
  "passed": [],
  "summary": { "errors": 0, "warnings": 1, "info": 0, "passed": 0, "scanned": 12, "unused": ["public/old-banner.png"] }
}
```

| Field | Description |
|-------|-------------|
| `schemaVersion` | `1`; only bumped on a breaking change to this shape |
| `command` | The command that produced the report |
| `projectDir` | Absolute project path |
| `ok` / `exitCode` | `ok` is `true` when `exitCode` is `0`; `exitCode` matches the process exit code |
| `issues` | Findings with severity `error`, `warn`, or `info`, sorted by severity and then by code |
| `passed` | Healthy checks (`doctor` only; empty for other commands) |
| `summary` | Counts (`errors`, `warnings`, `info`, `passed`) plus command-specific details: for example `unused` and `dynamicMaybe` for `scan-assets`, `renames` and `conflicts` for `fix-filenames`, `missingDependencies` and `files` for `setup`, `unusedAssets` and `filenameViolations` for `doctor` |

Each finding is `{ code, severity, message, file?, fix? }`.

## What It Generates

### `setup`

| File | Tool |
|------|------|
| `eslint.config.mjs` | ESLint (v9 flat config) |
| `prettier.config.mjs` | Prettier |
| `tailwind.css` (or custom path) | Tailwind CSS |
| `.husky/pre-commit` | Husky: runs [lint-staged](https://github.com/lint-staged/lint-staged), plus tests when chosen |
| `.lintstagedrc.json` | Husky: ESLint `--fix` on staged source files, and Prettier when "format on commit" is chosen (an existing lint-staged config is kept) |
| `.husky/pre-push` | Husky: runs the `build` script |
| `.husky/commit-msg` | Husky + Commitlint (when both selected) |
| `"prepare": "husky"` in `package.json` | Husky: installs the hooks for everyone who clones the repo (added to an existing `prepare` script) |
| `commitlint.config.mjs` | Commitlint |
| `tsconfig.json` path aliases | Shadcn UI |
| `vite.config.ts` / `vite.config.js` patched | Shadcn UI (Vite projects) |

### `test`

| File | Notes |
|------|-------|
| `vitest.config.ts` or `jest.config.ts` | Runner config |
| `jest.setup.ts` | Jest only |
| `__tests__/example.test.tsx` | Starter test file |
| `package.json` scripts | `test`, `test:watch`, `test:coverage` added |

## Flags

`setup` supports:

| Flag | Description |
|------|-------------|
| `--yes` | Non-interactive mode; skips all prompts and uses defaults (all tools except Shadcn, kebab-case, current directory) |
| `--tools <csv>` | Tools to configure: `tailwind`, `eslint`, `prettier`, `husky`, `commitlint`, `shadcn` (skips the tools prompt; unknown values are rejected) |
| `--convention <convention>` | Filename convention for ESLint: `kebab-case`, `PascalCase`, `camelCase`, `snake_case` |
| `--dry-run` | Runs the full pipeline but writes no files and executes no commands |
| `--check` | Read-only: report what `setup` would change; exit `1` if anything is missing |
| `--json` | Print the `--check` report as JSON (implies `--check`) |

`test` supports:

| Flag | Description |
|------|-------------|
| `--yes` | Non-interactive mode; auto-detects the framework and uses `--runner` (default Vitest) |
| `--runner <runner>` | `vitest`, `jest`, or `cypress` (skips the runner prompt) |
| `--dry-run` | Writes no files and executes no commands |
| `--check` | Read-only: exit `1` if no test runner is configured and wired to a `test` script |
| `--json` | Print the `--check` report as JSON (implies `--check`) |

`fix-filenames` supports:

| Flag | Description |
|------|-------------|
| `--convention <convention>` | `kebab-case`, `PascalCase`, `camelCase`, or `snake_case` |
| `--include <csv>` | Comma-separated extensions to scan (default: `ts,tsx,js,jsx,css,scss`) |
| `--yes` | Non-interactive mode; uses `--convention` (default kebab-case) and skips the confirmation |
| `--dry-run` | Computes and prints the rename plan without touching disk |
| `--check` | Read-only: one issue per file that breaks the convention or would collide; exit `1` if any |
| `--json` | Print the `--check` report as JSON (implies `--check`) |

`scan-assets` supports:

| Flag | Description |
|------|-------------|
| `--dir <csv>` | Comma-separated asset directories to scan, relative to the project (default: `public,static,assets`, whichever exist) |
| `--exclude <csv>` | Comma-separated directories to exclude, added to the defaults (`.next,dist,build,.graphify` and the framework's build output) |
| `--include <csv>` | Comma-separated asset extensions to scan |
| `--fix` | Delete unused assets after confirmation |
| `--yes` | Non-interactive mode; skips prompts and the confirmation |
| `--dry-run` | Prints the report without deleting anything |
| `--check` | Read-only: exit `1` if any asset is unused (dynamic matches are `info`, not issues) |
| `--json` | Print the report as JSON (implies `--check`) |

`doctor` supports:

| Flag | Description |
|------|-------------|
| `--convention <convention>` | Filename convention to check (default: read from `eslint.config`) |
| `--json` | Print the report as JSON |

## MCP server

`volt-fast-mcp` is an MCP server that exposes Volt Fast to AI agents over stdio. All of its tools are advisory or read-only, and none of them writes to disk.

| Tool | Description |
|------|-------------|
| `detect_project` | Framework, package manager, and toolchain of a directory |
| `plan_setup` | Config file contents and the install command for a set of tools |
| `plan_test_setup` | Test runner configs, scripts, and the install command |
| `doctor_project` | The `doctor` report: structured findings with stable codes |

## Roadmap

Planned work toward making Volt Fast a project quality and maintenance assistant is tracked in [docs/roadmap.md](docs/roadmap.md). Released changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions, coding conventions, and the PR process, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community guidelines. Bug reports and feature requests should use the issue templates.

## License

[ISC](LICENSE)
