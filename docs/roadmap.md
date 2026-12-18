# Volt Fast roadmap

Volt Fast is evolving from a frontend setup CLI into a reliable project quality and maintenance assistant. It should answer three questions about any frontend repository:

1. What is configured in this project?
2. What is missing, broken, or inconsistent?
3. What changes can Volt Fast safely apply?

**Definition of success:** Volt Fast can run against an unfamiliar repository and produce a trustworthy report before changing anything. Every mutation is previewable, validated, reversible where practical, safe for CI, and available in both human-readable and machine-readable formats.

Status: ✅ done · 🟡 partly done · ⬜ not started

## P0 — Reliability and automation safety

| # | Item | Status | Notes |
|---|------|--------|-------|
| 1 | Truly non-interactive `--yes` | ✅ | `--yes` never prompts; the project directory defaults to the current directory; the install confirmation is skipped; Shadcn is opt-in and runs `shadcn init --yes --defaults` with stdin closed. Without `--yes`, a prompt in a non-TTY fails with exit `2`. |
| 2 | Strict CLI input validation | ✅ | `--tools`, `--include`, `--dir`, `--exclude`, `--convention`, `--runner` reject unknown, empty, and duplicate values and list valid ones. `--check`/`--json` with `--fix`/`--dry-run` is rejected. All validation runs before any write. |
| 3 | Universal `--check` + exit codes | ✅ | `setup`, `test`, `fix-filenames`, `scan-assets` accept `--check`. Exit `0` = clean, `1` = issues found, `2` = invalid usage or failure (Commander parse errors included). |
| 4 | JSON output | ✅ | `--json` (implies `--check`) on all commands; stdout carries only the JSON, logs go to stderr. Schema documented in the README and covered by tests (`schemaVersion: 1`). |
| 5 | Path safety for destructive operations | ✅ | `deleteAssets()` re-validates each target right before deleting: no absolute paths, no `..`, no symlinked parent leading outside, regular files only, and files changed since the scan are kept. Rename operations are next (see #8). |

## P1 — Core quality features

| # | Item | Status | Notes |
|---|------|--------|-------|
| 6 | `volt-fast doctor` | 🟡 | Shipped: shared diagnostics model in `src/diagnostics` (stable codes, severity, message, file, fix), human + JSON output, MCP tool `doctor_project`. Checks: package.json, framework, package manager/lockfiles, TypeScript, ESLint, Prettier, Tailwind, test runner, scripts, Husky hooks, dependency declarations/installation, filename convention, unused assets. **Not yet:** actually loading the ESLint config to catch runtime errors, and generated-config drift beyond `setup --check`. No `doctor --fix` until individual fixes have safe plans. |
| 7 | Unified preview and diff output | ⬜ | Complete `--dry-run` change plan (deps, files to create/update/rename/delete, imports, scripts) and `--diff` for existing files. |
| 8 | Transactional renames | ⬜ | Preflight validation, collision/cycle detection, staging names, import-rewrite verification, rollback, backup manifest. |
| 9 | TypeScript/Vite alias resolution | ⬜ | Rewrite `@/…` imports via `compilerOptions.paths`, `baseUrl`, Vite aliases; report unresolved ones. |

## P2 — Better project intelligence

| # | Item | Status | Notes |
|---|------|--------|-------|
| 10 | More accurate asset scanning | ⬜ | Layered matching (exact path → URL path → import path → basename) and framework-aware parsing (JSX, CSS `url()`, HTML, Next.js metadata, manifests, Vue/Svelte/Astro). Ambiguous matches stay manual-review. |
| 11 | Project presets | ⬜ | `volt-fast preset list`, `setup --preset nextjs`; data-driven presets. |
| 12 | `volt-fast.config.ts` | ⬜ | Repository-level defaults validated with Zod; CLI flags override; `--no-config`. |
| 13 | Monorepo support | ⬜ | pnpm/npm/Yarn workspaces, Turborepo, Nx; `doctor --workspace`. |

## P3 — Expanded tooling

| # | Item | Status | Notes |
|---|------|--------|-------|
| 14 | Playwright support | ⬜ | `doctor` already recognizes Playwright; scaffolding still to do. |
| 15 | CI workflow generation | ⬜ | `volt-fast ci --provider github`. |
| 16 | Dependency health (`volt-fast deps`) | 🟡 | `doctor` covers duplicate declarations, packages not installed, and package-manager mismatch. Unused dependencies, missing peers, duplicate packages, and scripts pointing to missing binaries remain. |
| 17 | Expanded MCP tools | 🟡 | `doctor_project` added (read-only). Still to add: `scan_assets`, `plan_filename_rename`, `validate_project`, `get_project_summary`, `generate_ci_workflow`. Mutation tools must return a plan and require explicit confirmation. |

## Multi-framework support

Volt Fast was extended beyond Next.js and Vite one framework adapter per pull request, released in 2.0.0 (beta first, as 2.0.0-beta.0). See [frameworks.md](frameworks.md) for the design and the current support table.

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Framework adapter registry; Next.js, Vite (React), and generic moved onto it | ✅ |
| 2 | Astro | ✅ |
| 3 | Vue and Nuxt | ✅ |
| 4 | Svelte and SvelteKit | ✅ |
| 5 | Angular | ✅ |
| 6 | React Router (and Remix), SolidJS and SolidStart | ✅ |
| 7 | Docs, release notes, version bump | ✅ |

shadcn/ui is only offered where shadcn/ui officially supports the framework (Next.js, Vite, React Router/Remix, Astro with React). Community ports for Vue, Svelte, Angular, and Solid are not wired in.

## Codebase structure

`cli.ts` still holds most orchestration. It is being split gradually toward:

```text
src/
  cli/          errors (exit codes), options (strict flag parsing)    ✅
  commands/     per-command logic returning results                    🟡 check-reports.ts
  diagnostics/  shared findings model + doctor checks                  ✅
  frameworks/   one adapter per framework + registry                   ✅
  output/       human and JSON formatting                              ✅
  prompts/      interactive prompts                                    ⬜
  services/     config-writer, package-manager, husky                  ⬜
  generators/                                                          (existing)
  utils/                                                               (existing)
```

Command modules return results; formatting happens in the output layer, so the CLI, JSON output, tests, and MCP server share one behavior.

## Testing strategy

- ✅ Command-level tests for exit codes and non-interactive behavior (`tests/integration/cli-exit-codes.test.ts` spawns the compiled CLI with stdin closed)
- ✅ Safety tests for deletion boundaries, traversal, absolute paths, symlinks, and missing or changed files
- ✅ JSON schema tests
- ✅ Tests for malformed `package.json` / `tsconfig.json` and missing configs
- ⬜ Filesystem tests for Windows-style case-only renames
- ⬜ Snapshot/fixture tests for generated configs
- ⬜ Nested `.gitignore` and monorepo layouts

Every destructive feature needs both a pure plan test and an integration test against a temporary project.

## Recommended order for the remaining work

1. Unified dry-run/diff output (#7)
2. Transactional filename renaming (#8), with the same path-safety checks deletion now has
3. TypeScript/Vite alias resolution (#9)
4. Path-aware and framework-aware asset scanning (#10)
5. Presets and `volt-fast.config.ts` (#11, #12)
6. Monorepo support (#13)
7. Playwright, CI generation, dependency health, and expanded MCP tools (#14–#17)
