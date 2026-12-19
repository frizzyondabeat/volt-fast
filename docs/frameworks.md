# Framework support

Volt Fast detects the framework a project uses and adapts every command to it: which packages `setup` installs, how Tailwind CSS is wired in, which ESLint rules are generated, which test-runner templates `test` writes, which files `fix-filenames` scans and must never rename, and which folders the asset scanner skips.

## Supported frameworks

| Framework | Detected by | Tailwind CSS 4 | ESLint additions | Test runners | shadcn/ui |
|-----------|-------------|----------------|------------------|--------------|-----------|
| Next.js | `next.config.*` or the `next` dependency | `@tailwindcss/postcss` in `postcss.config.mjs` | React, React Hooks, `@next/eslint-plugin-next` (core web vitals) | Vitest, Jest (`next/jest`), Cypress E2E | ✅ |
| React Router | `react-router.config.*`, `@react-router/dev`, or `@remix-run/dev` (Remix v2) | `@tailwindcss/vite` plugin in `vite.config` | React, React Hooks; `no-empty-pattern` off in route modules (`meta({}: Route.MetaArgs)`) | Vitest (standalone config without the React Router plugin, `@testing-library/react`), Cypress E2E | ✅ (`@/*` points at `app/`) |
| Vite (React) | `vite.config.*` or the `vite` dependency, with `react` | `@tailwindcss/vite` plugin in `vite.config` | React, React Hooks | Vitest, Jest, Cypress component testing | ✅ |
| Angular | `angular.json` or the `@angular/core` dependency | `@tailwindcss/postcss` in `.postcssrc.json` (`src/styles.css` is already in `angular.json`) | `angular-eslint` (`tsRecommended` for `.ts`, `templateRecommended` + `templateAccessibility` for `.html`, inline templates processed) | Vitest through `ng test` (the `@angular/build:unit-test` builder; Karma projects are switched to it), Cypress E2E | ❌ (Spartan UI is a community project) |
| Astro | `astro.config.*` or the `astro` dependency | `@tailwindcss/vite` under `vite.plugins` in `astro.config` | `eslint-plugin-astro` on ESLint 10 (+ React Hooks rules for React islands) | Vitest (`getViteConfig`), Cypress E2E | ✅ (React islands) |
| Nuxt | `nuxt.config.*` or the `nuxt` dependency | `@tailwindcss/vite` under `vite.plugins` and the CSS entry in `css`, both in `nuxt.config` | `eslint-plugin-vue` (`flat/essential`), `no-undef` off for auto-imports, single-word page/layout names allowed | Vitest (`@nuxt/test-utils`, `environment: 'nuxt'`), Cypress E2E | ❌ (shadcn-vue is a community port) |
| Vue | the `vue` dependency (Vite) | `@tailwindcss/vite` plugin in `vite.config` | `eslint-plugin-vue` (`flat/essential`, as `create-vue` uses), TypeScript parser for `<script lang="ts">` | Vitest (`@vue/test-utils`, jsdom), Cypress component testing | ❌ (shadcn-vue is a community port) |
| SvelteKit | the `@sveltejs/kit` dependency | `@tailwindcss/vite` plugin in `vite.config` | `eslint-plugin-svelte` (`recommended`), TypeScript parser for `<script lang="ts">` | Vitest (`@testing-library/svelte`, jsdom), Cypress E2E | ❌ (shadcn-svelte is a community port) |
| Svelte | `svelte.config.*` or the `svelte` dependency (Vite) | `@tailwindcss/vite` plugin in `vite.config` | as SvelteKit | Vitest (`@testing-library/svelte`, jsdom), Cypress component testing | ❌ |
| SolidStart | the `@solidjs/start` dependency | `@tailwindcss/vite` in `vite.config` (v2) or under `vite.plugins` in `app.config` (v1) | `eslint-plugin-solid` (`typescript` or `recommended` config) | Vitest (`vite-plugin-solid`, `@solidjs/testing-library`, jsdom), Cypress E2E | ❌ (solid-ui is a community port) |
| Solid | the `solid-js` dependency (Vite) | `@tailwindcss/vite` plugin in `vite.config` | as SolidStart | as SolidStart | ❌ |
| Vite (no React) | any other Vite project: Qwik, Lit, Preact, vanilla, ... | `@tailwindcss/vite` plugin in `vite.config` | none beyond the shared TypeScript and filename rules | Vitest (jsdom, extends `vite.config`), Cypress E2E | ❌ (React only) |
| Generic | anything else | CSS import only, with a warning to add the integration for your build tool | React rules only if the project depends on `react` | Vitest, Jest (Node), Cypress E2E | only if the project depends on `react` (delegated to `shadcn init`) |

### Frameworks Volt Fast does not know

A project on an unknown framework gets the setup that is true of every project, never another framework's:

- **Built with Vite** (Qwik, Lit, Preact, vanilla TypeScript, ...): detected as *Vite (no React)*. Tailwind goes in through the Vite plugin, added to `vite.config`, or into a new `vite.config` when the project has none (Vite's vanilla and Lit templates ship without one). ESLint gets the shared TypeScript and filename rules, Vitest runs in jsdom with the project's own Vite plugins, and shadcn/ui is not offered. `doctor` says that no supported UI framework was found.
- **Anything else** (Express, Ember, a custom webpack build, ...): the generic setup. Tailwind's import is added to the app's existing entry stylesheet (or `src/styles.css`), and `setup` warns that Tailwind still needs an integration for the build tool, since there is none to hook into. React rules and shadcn/ui only apply when the project depends on `react`.

In both cases Tailwind's import goes into the stylesheet the app already loads when it has a common name (`src/style.css`, `index.css`, `styles.css`, `global.css` or `app.css`), instead of a new file nothing imports. Framework-specific lint rules (like Qwik's `eslint-plugin-qwik`) are up to you; an existing ESLint config is kept.

Remix v2 projects are handled as React Router, Remix's successor; the conventions Volt Fast relies on (`app/`, the Vite plugin) are the same.

Progress is tracked in [roadmap.md](roadmap.md#multi-framework-support).

### Files `fix-filenames` never renames

| Framework | Protected |
|-----------|-----------|
| Next.js | App Router special files (`page`, `layout`, `route`, `loading`, `error`, `not-found`, `template`, `default`, metadata files like `icon` and `opengraph-image`, ...), `middleware`/`proxy`, `instrumentation`, everything under `pages/` or `src/pages/` |
| Angular | files `angular.json` references by path: `src/main.ts`, `src/main.server.ts`, `src/styles.*`, `src/index.html`, `src/polyfills.*`, `src/environments/*`, `server.ts` |
| Astro | everything under `src/pages/` (file name = URL), `[param]` files anywhere, `src/middleware.*`, `src/env.d.ts`, `src/content.config.*`, `src/live.config.*`, `src/actions/index.*` |
| Nuxt | everything under `pages/`, `layouts/`, `middleware/`, `plugins/` (with or without the Nuxt 4 `app/` prefix) and `server/`, `[param]` files, `app.vue`, `error.vue`, `app.config.*` |
| Vue | nothing: Vue Router maps routes in code |
| SvelteKit | every `+` file (`+page`, `+layout`, `+server`, `+error`, ...), everything under `src/params/`, `src/hooks.*`, `src/app.*` (`app.html`, `app.d.ts`), `src/service-worker.*`, `src/instrumentation.*` |
| Svelte | nothing |
| React Router | everything under `app/routes/` (referenced by path from `app/routes.ts`, or found by name with flat routes), `app/root.*`, `app/routes.*`, `app/entry.client.*`, `app/entry.server.*` |
| SolidStart | everything under `src/routes/`, `[param]` files, `src/app.*`, `src/entry-client.*`, `src/entry-server.*`, `src/global.d.ts`, `src/middleware` |
| Solid | nothing |
| Vite (no React) | nothing |
| Generic | the union of all of the above |

The generated ESLint filename-convention rule (`eslint-plugin-check-file`) skips the same files, so `eslint .` and `fix-filenames` agree.

Component files (`.astro`, `.vue`, `.svelte`) are renamed like any other source file, and imports inside them are rewritten, since TypeScript cannot parse them.

Alias imports are rewritten in every file, component or not. The aliases come from:

- wildcard tsconfig `paths` (`"@/*": ["./src/*"]`), from `tsconfig.json` and `tsconfig.app.json`
- wildcard package.json `imports` (`"#lib/*": "./src/lib/*"`, which SvelteKit 3 uses)
- the framework's built-in aliases: SvelteKit 2's `$lib`, and Nuxt's `~`/`@` (the source dir, `app/` in Nuxt 4) and `~~`/`@@` (the root)

For Angular, component templates (`.html`) are scanned too. The `templateUrl`, `styleUrl` and `styleUrls` paths in `@Component` metadata are rewritten when the file they point to is renamed, since they are strings, not imports.

An import Volt Fast cannot resolve, for example through an alias defined only in a bundler config, is listed for you to check by hand.

### Prettier

`setup --tools prettier` adds the framework's official Prettier plugin, so its component files are formatted: `prettier-plugin-svelte` for Svelte and SvelteKit, `prettier-plugin-astro` for Astro. Vue files need no plugin, and Angular templates use Prettier's built-in `angular` parser. `prettier-plugin-tailwindcss` always stays last in the plugin list, as it requires.

When several frameworks match, the most specific wins: a meta-framework beats the UI library it builds on, and plain Vite is tried last because most frameworks also use Vite: Vite + React first, then any other Vite project. A project matches no framework only when none of the config files or dependencies above is present; it then gets the generic setup, and `fix-filenames` protects every framework's special files to be safe.

Special files only count where the framework looks for them. For Next.js, App Router names (`page`, `layout`, `icon`, ...) are protected under `app/` or `src/app/`; `middleware`, `proxy` and `instrumentation` at the project root or in `src/`; and `_app`, `_document` and `_error` in `pages/`. A `src/components/icon.tsx` is renamed like any other file.

### Known limitations

- **pnpm 11+ build approvals.** pnpm refuses to install when a dependency's build script has not been approved (`ERR_PNPM_IGNORED_BUILDS`, common in fresh Nuxt projects for `esbuild`). Volt Fast's installs fail the same way until you run `pnpm approve-builds` or list the packages under `allowBuilds` in `pnpm-workspace.yaml`.
- **Tailwind 3 and legacy ESLint configs.** `setup` configures Tailwind 4 and ESLint flat config (ESLint 9; ESLint 10 for Astro, whose plugin requires it). It refuses to run over Tailwind 3 (upgrade first with `npx @tailwindcss/upgrade`) or over a legacy `.eslintrc*` with no flat config (migrate first with `npx @eslint/migrate-config .eslintrc.json`), because finishing would break the build or your current lint.
- **TypeScript 7.** typescript-eslint does not support TypeScript 7 yet (its peer range is `<6.1`). `setup --tools eslint` refuses to run on a TypeScript 7 project instead of failing halfway through the install, and `doctor` reports it as `ESLINT_TS_UNSUPPORTED`. Keep your current linter (recent `create-vite` templates use oxlint) or pin `typescript` to `~6`.

## How it works

Each framework is one adapter object in `src/frameworks/<id>.ts`, registered in `src/frameworks/registry.ts`. The adapter type (`src/frameworks/types.ts`) has these fields:

| Field | Used by |
|-------|---------|
| `detect.configFiles`, `detect.dependencies`, `detect.requiresDependency` | detection (`detectProject`, `doctor`, the MCP `detect_project` tool); `requiresDependency` narrows a match, so Vite only counts as Vite + React when `react` is a dependency |
| `note` | shown next to "<name> detected" in `doctor` |
| `usesVite` | the `vite` detection token, shadcn alias setup |
| `ui` | shared UI-library ESLint rules (React today) |
| `sourceExtensions` | default extensions for `fix-filenames` and `doctor`'s filename check |
| `isProtectedFile(path)`, `protectedGlobs` | files `fix-filenames` never renames and the ESLint filename rule skips (routes, layouts, special files); a contract test keeps the two in sync |
| `outputDirs`, `lintIgnores` | global ignores in the generated ESLint config, and asset-scan excludes (only the detected framework's folders, anchored at the project root) |
| `tailwind` | CSS entry candidates, integration packages, and a `patchConfig` that wires Tailwind into the framework's config |
| `eslint(ctx)` | packages, imports, and config entries for a fresh `eslint.config.mjs` |
| `prettier` | Prettier plugins and parser overrides for component files |
| `importAliases` | built-in import aliases (beyond tsconfig `paths`), so renames can rewrite aliased imports |
| `test` | runner packages, config/example templates, and package.json scripts when the framework runs tests through its own CLI (`ng test`) |
| `shadcn.supported`, `shadcn.srcDir`, `shadcn.requiresReact` | whether `setup --tools shadcn` is allowed (for the generic adapter, only with `react`), and where the `@/*` alias points when it is not `src/` |

Detection reads the project root once: one directory listing and one `package.json` read, shared by every check.

## Adding a framework

1. Create `src/frameworks/<id>.ts` exporting a `FrameworkAdapter`. Link the official guide each template follows in a comment.
2. Register it in `FRAMEWORKS` in `src/frameworks/registry.ts`. Order matters: put it before any framework it builds on.
3. Reuse the helpers in `src/frameworks/shared.ts` (`patchViteConfigForTailwind`, `patchPostcssForTailwind`, `reactEslint`, `stem`, ...) before writing new ones.
4. Add tests in `tests/frameworks/`. The contract tests in `registry.test.ts` run against every registered adapter automatically. Add detection, special-file, and generated-config tests of your own.
5. Smoke-test on a project created with the framework's official scaffolder: `volt-fast setup . --yes`, then the project's own lint, test, and build must pass.
6. Add the framework to the table above and to the README.

### Astro and ESLint 10

Every `eslint-plugin-astro` release requires ESLint 10, so Astro projects get ESLint 10 and `@eslint/js` 10. `eslint-plugin-react` does not support ESLint 10 yet (it crashes on it), so React islands get the React Hooks rules (`eslint-plugin-react-hooks`) without `eslint-plugin-react`'s JSX rules. Every other framework stays on ESLint 9.
