# Changelog

All notable changes to Volt Fast. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 2.0.0-beta.4

### Fixed

- **`setup` failed on Astro projects that use npm.** Every `eslint-plugin-astro` release requires ESLint 10, but setup installed ESLint 9, and npm refused the install (`ERESOLVE`) before anything was set up. pnpm only warned, so the problem went unnoticed. Astro projects now get ESLint 10 and `@eslint/js` 10. React islands keep the React Hooks rules but not `eslint-plugin-react`, which does not support ESLint 10 yet. Other frameworks are unchanged.
- **Astro projects that still have `eslint-plugin-react`** (from an earlier setup) can't move to ESLint 10. `setup` now stops before installing anything (exit 2) and says to remove it first.
- **`setup --check` and `doctor` reported an Astro project on ESLint 9 as healthy.** `--check` now reports a dependency on the wrong major version, and `doctor` warns when an Astro project's ESLint is older than 10.
- **JavaScript-only React islands could not parse `.jsx` files** without `eslint-plugin-react`'s preset. The generated config now turns JSX parsing on for `.jsx` files.

## 2.0.0-beta.3

Fixes from a stress test of 2.0.0-beta.2 on fresh starters: after `setup`, the first commit now passes, and a second `setup` run changes nothing.

### Fixed: setup and git hooks

- **Husky hooks failed every commit for npm users.** The pre-commit hook ran `npm lint` and `npm format:fix`, and the pre-push hook `npm build`; npm rejects all three ("Unknown command"). Hooks now run scripts as `npm run <script>` (`yarn <script>`, `pnpm run`, `bun run`).
- **The pre-commit hook called a `lint` script setup never added**, so it failed in Astro, Nuxt, Vue and other starters without one, on every package manager. It now runs [lint-staged](https://github.com/lint-staged/lint-staged): ESLint `--fix` on the staged source files, and Prettier when "format on commit" is chosen. Fixes are re-staged, and only staged files are touched (the old format step rewrote the whole repo on every commit without staging the result). An existing lint-staged config is kept, and with nothing to run the hook is not written.
- **Hooks downloaded their tools on every commit.** The commit-msg hook ran `pnpx commitlint`, which fetches commitlint from the registry instead of using the installed one. Hooks now run installed binaries (`pnpm exec`, `npx --no --`, `yarn`, `bunx`).
- **Tests on commit started a watcher.** `vitest` without `run` never exits in a terminal. The hook now runs `test:run`. Cypress is left out of the hook (too slow; run it in CI), with a warning.
- **Hooks were not installed for anyone who cloned the repo.** Setup now adds `husky` to the `prepare` script, keeping an existing one (SvelteKit's `svelte-kit sync`), instead of running `husky init`, which also wrote a default `npm test` hook.
- **Running setup a second time broke ESLint.** The second run added another `import checkFile` to `eslint.config.mjs` ("Identifier 'checkFile' has already been declared"). Setup now leaves a config that already has the filename rule unchanged, and keeps a convention you set there yourself.
- **Case-only renames were invisible to git on macOS and Windows.** After setup renamed `App.tsx` to `app.tsx`, git kept tracking `App.tsx`, so the first commit failed lint and Linux CI could not resolve `./app`. Renames that change only letter case are now recorded in git, as `git mv` does.
- **The pre-push hook ran a `build` script that did not exist.** It is skipped, with a warning, when `package.json` has no `build` script.

### Fixed: fix-filenames (and setup's rename step)

- **NodeNext imports lost their `.js` extension** (`./lib/DateHelper.js` became `./lib/date-helper`), which breaks the build, and alias imports with `.js` were not rewritten. The extension is kept.
- **Explicit `.tsx` extensions were dropped**, and `?raw`/`?url` query imports, `vi.mock()`/`jest.mock()`, `require.resolve()` and `new URL('./x', import.meta.url)` paths were not rewritten. They are now, each in its original style.
- **Paths outside source files were not updated:** `<script src="/src/Main.tsx">` in `index.html`, `main` in `package.json`, `include` in `tsconfig.json`. They are now.
- **A rename could make an import ambiguous:** `MyButton.tsx` → `my-button.tsx` next to an existing `my-button.ts` left `./my-button` pointing at one of them, and the run reported success. Such renames are now reported as conflicts and skipped.
- Renames no longer load the project into ts-morph: references are rewritten from the source text, which also makes large renames faster.

### Fixed: scan-assets

- **`scan-assets --fix` could delete images that were in use:**
  - images in the root of `public/` loaded through a template string (`` `/${name}.png` ``)
  - URL-encoded references (`/space%20name.png`)

  Template-string images are now kept as *dynamic — needs manual review*, and encoded references count as *used*. An image referenced in other letter case (`/upper.png` for `UPPER.PNG`) is also kept for review instead of being deleted.
- **A longer filename hid an unused image:** `old-logo.png` in source counted as a use of `logo.png`. Names now match whole.
- **`scan-assets` and `doctor` slowed down sharply on large projects.** Each asset was searched for in every file. Now every file is read once into an index of the names it mentions. A project with 10,000 images and 20,000 source files scans in under a second, down from over five. Lockfiles are no longer read.

### Fixed: Prettier, doctor and MCP

- **Setup wrote a second Prettier config that Prettier ignored** when the project configured Prettier through a `"prettier"` key in `package.json`, `.prettierrc.json5`, `.prettierrc.toml` or a `.mts`/`.cts` config. These are now recognized, and `doctor` uses the same list.
- **The generated Prettier config used `jsxBracketSameLine`,** which Prettier 3 removed. It now uses `bracketSameLine`.
- **`doctor` reported "No lockfile found" inside monorepo packages.** It now finds the workspace lockfile in a parent folder, up to the repo root.
- **The MCP server accepted any folder path.** A folder that did not exist was reported as an empty "generic" project, and a relative path was resolved against the server's own folder instead of the caller's. `projectDir` must now be an absolute path to an existing folder.

### Changed

- **`setup` stops before installing anything (exit 2) when finishing would leave the project broken:** no `package.json` (it used to create one, and `node_modules`, in whatever folder it ran in), an invalid one, ESLint over a legacy `.eslintrc*`, or Tailwind CSS over Tailwind 3. `setup --check` reports the same cases as errors.
- `setup` with Husky installs `lint-staged` when the pre-commit hook lints or formats.
- `fix-filenames` and `setup` warn before renaming when the project has uncommitted changes or is not in git.

## 2.0.0-beta.2

### Fixed

- **`setup` offered custom React hooks to every project.** Without `--yes`, Vue, Nuxt, Svelte, SvelteKit, Angular and Solid projects were asked "Do you want to include custom hooks?", and answering yes copied React code into `hooks/`. The question is now asked only in React projects (Next.js, Vite + React, React Router, and Astro or other projects that depend on `react`), and it says "custom React hooks".

## 2.0.0-beta.1

### Fixed

- **Vite projects that are not React** (Qwik, Lit, Preact, vanilla TypeScript) were treated as Vite + React: `setup` installed React lint rules, `test` added React Testing Library, and shadcn/ui was offered. They are now detected as *Vite (no React)* and get only what applies to every Vite project. See [frameworks Volt Fast does not know](docs/frameworks.md#frameworks-volt-fast-does-not-know).
- **`setup --tools eslint` failed on fresh npm projects.** `@eslint/js` was installed unpinned, resolved to 10.x, which requires ESLint 10, and npm refused the install (`ERESOLVE`). It is now pinned to `^9` like `eslint`.
- **Tailwind in a Vite project without `vite.config`** (Vite's vanilla and Lit templates) needed a manual step; `setup` now creates `vite.config` with the plugin, as Tailwind's guide does. A config with no `plugins` option gets one.
- **Tailwind went into a new stylesheet nothing imports** when the app's entry stylesheet had another name (Qwik's `src/global.css`). For frameworks Volt Fast does not know, the common names are checked first.
- **Projects with no recognized framework** were offered shadcn/ui without React, and Tailwind was added without any build integration, silently. shadcn/ui now needs `react`, and `setup` warns which Tailwind integration to add.

### Changed

- The `vite` framework id now means Vite + React only. Non-React Vite projects report `vite-generic` (in `doctor --json` and the MCP `detect_project` and `plan_test_setup` tools).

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
