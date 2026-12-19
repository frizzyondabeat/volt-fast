import consola from 'consola';
import fs from 'fs-extra';
import path from 'path';
import { Node, Project } from 'ts-morph';
import type { ArrayLiteralExpression, Expression, SourceFile } from 'ts-morph';
import { resolveFramework } from '../frameworks/index.js';
import { findExistingConfig } from '../utils/find-config.js';
import { formatCode } from '../utils/format.js';
import type { FilenameConvention, GeneratorOptions } from './types.js';

/** Whether a given existing flat-config filename is CommonJS (so injected
 * code must use `require()`, not `import`) — `.cjs` always is, `.mjs`/`.ts`/
 * `.mts` never are, and plain `.js` depends on the nearest package.json's
 * `"type"` field (CommonJS unless it says `"module"`). Pure — takes the
 * already-read package.json `type` value rather than doing its own I/O. */
export function isCommonJsConfigFile(
  filename: string,
  packageJsonType: string | undefined
): boolean {
  if (filename.endsWith('.cjs')) return true;
  if (filename.endsWith('.mjs') || filename.endsWith('.mts')) return false;
  if (filename.endsWith('.ts')) return false;
  return packageJsonType !== 'module';
}

/** Resolves an expression down to the array literal it ultimately points at,
 * unwrapping a single level of helper-function wrapping (`defineConfig([...])`,
 * `tseslint.config([...])`, etc. — the first array-typed argument) and
 * variable references (`const eslintConfig = ...; export default eslintConfig;`).
 * Returns null if it can't be resolved to an array literal at all. */
function resolveToArrayLiteral(
  expr: Expression | undefined,
  sourceFile: SourceFile
): ArrayLiteralExpression | null {
  if (!expr) return null;
  if (Node.isArrayLiteralExpression(expr)) return expr;

  if (Node.isCallExpression(expr)) {
    const arrayArg = expr.getArguments().find((arg) => Node.isArrayLiteralExpression(arg));
    return arrayArg && Node.isArrayLiteralExpression(arrayArg) ? arrayArg : null;
  }

  if (Node.isIdentifier(expr)) {
    for (const decl of sourceFile.getVariableDeclarations()) {
      if (decl.getName() === expr.getText()) {
        const resolved = resolveToArrayLiteral(decl.getInitializer(), sourceFile);
        if (resolved) return resolved;
      }
    }
  }

  return null;
}

/** Finds the config array in an ESLint flat config file, however it's
 * structured — a direct `export default [...]`/`module.exports = [...]`,
 * one wrapped in a helper call like `defineConfig([...])`, or assigned to a
 * variable first and exported/assigned separately (the pattern
 * `create-next-app` itself now generates: `const eslintConfig =
 * defineConfig([...]); export default eslintConfig;`). Returns null if none
 * of these shapes match, so the caller can fall back to warning the user. */
function findConfigArray(sourceFile: SourceFile): ArrayLiteralExpression | null {
  const exportAssignment = sourceFile
    .getExportAssignments()
    .find((ea) => !ea.isExportEquals());
  if (exportAssignment) {
    const resolved = resolveToArrayLiteral(exportAssignment.getExpression(), sourceFile);
    if (resolved) return resolved;
  }

  for (const statement of sourceFile.getStatements()) {
    if (!Node.isExpressionStatement(statement)) continue;
    const inner = statement.getExpression();
    if (
      Node.isBinaryExpression(inner) &&
      inner.getOperatorToken().getText() === '=' &&
      inner.getLeft().getText() === 'module.exports'
    ) {
      const resolved = resolveToArrayLiteral(inner.getRight(), sourceFile);
      if (resolved) return resolved;
    }
  }

  return null;
}

/** What an existing config already does with eslint-plugin-check-file,
 * read from its syntax tree so comments do not count: whether it sets the
 * filename rule (and to which convention), and the name it imports or
 * requires the plugin under. */
export function inspectCheckFile(
  text: string,
  fileName = 'eslint.config.mjs'
): { hasRule: boolean; pluginBinding: string | null; configuredConvention: string | null } {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile(fileName, text, { overwrite: true });
  let pluginBinding: string | null = null;
  for (const decl of sourceFile.getImportDeclarations()) {
    if (decl.getModuleSpecifierValue() === 'eslint-plugin-check-file') {
      pluginBinding = decl.getDefaultImport()?.getText() ?? decl.getNamespaceImport()?.getText() ?? pluginBinding;
    }
  }
  for (const decl of sourceFile.getVariableDeclarations()) {
    const init = decl.getInitializer();
    if (init && Node.isCallExpression(init) && init.getExpression().getText() === 'require') {
      const [arg] = init.getArguments();
      if (arg && Node.isStringLiteral(arg) && arg.getLiteralValue() === 'eslint-plugin-check-file') {
        pluginBinding = decl.getName();
      }
    }
  }
  let hasRule = false;
  let configuredConvention: string | null = null;
  sourceFile.forEachDescendant((node) => {
    if (!Node.isPropertyAssignment(node)) return;
    const name = node.getNameNode();
    if (!Node.isStringLiteral(name) || name.getLiteralValue() !== 'check-file/filename-naming-convention') return;
    hasRule = true;
    const match = /['"]\*\*\/\*['"]\s*:\s*['"]([A-Z_]+)['"]/.exec(node.getInitializer()?.getText() ?? '');
    configuredConvention = match?.[1] ?? configuredConvention;
  });
  return { hasRule, pluginBinding, configuredConvention };
}

/** The filename-convention rule, skipping files whose names the framework
 * requires (routes, special files), which `fix-filenames` never renames. */
function checkFileEntry(convention: FilenameConvention, protectedGlobs: string[], binding = 'checkFile'): string {
  const ignores = protectedGlobs.length > 0
    ? `ignores: [${protectedGlobs.map((glob) => `'${glob}'`).join(', ')}], `
    : '';
  return `{ ${ignores}plugins: { 'check-file': ${binding} }, rules: { 'check-file/filename-naming-convention': ['error', { '**/*': '${convention}' }, { ignoreMiddleExtensions: true }] } }`;
}

export async function generateEslintConfig(
  options: GeneratorOptions
): Promise<[string, string][]> {
  const { enabledTools, detectedTools, settings, projectDir } = options;
  const hasTs = detectedTools.includes('typescript');
  const hasPrettier = enabledTools.includes('prettier');
  const convention: FilenameConvention =
    settings.filenameConvention ?? 'KEBAB_CASE';

  // Check for an existing ESLint flat config to extend rather than overwrite
  const existingFlat = await findExistingConfig(projectDir, [
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.cjs',
    'eslint.config.ts',
    'eslint.config.mts',
  ]);

  if (existingFlat) {
    const fullPath = path.join(projectDir, existingFlat);
    let existing = await fs.readFile(fullPath, 'utf-8');

    let packageJsonType: string | undefined;
    try {
      const pkg = await fs.readJSON(path.join(projectDir, 'package.json'));
      packageJsonType = pkg.type;
    } catch {
      packageJsonType = undefined;
    }
    const isCjs = isCommonJsConfigFile(existingFlat, packageJsonType);

    // `.cjs` (and `.js` without "type": "module") can't use `import` syntax —
    // Node throws a hard SyntaxError loading it. Match whatever module
    // system the existing config actually uses.
    const importStatement = (name: string, pkg: string): string =>
      isCjs ? `const ${name} = require('${pkg}');` : `import ${name} from '${pkg}';`;

    // Match by package name, not import text: the file may use other quotes
    // or names (a second setup run reads back our own Prettier-formatted
    // output, with double quotes).
    const newImports: string[] = [];
    const newEntries: string[] = [];
    const { hasRule, pluginBinding, configuredConvention } = inspectCheckFile(existing, fullPath);
    if (hasRule) {
      if (configuredConvention && configuredConvention !== convention) {
        consola.warn(
          `${existingFlat} already enforces ${configuredConvention} filenames; keeping it. Edit the check-file rule to switch to ${convention}.`
        );
      }
    } else if (pluginBinding) {
      consola.warn(
        `${existingFlat} already loads eslint-plugin-check-file without its filename rule; add the rule by hand:\n${checkFileEntry(convention, resolveFramework(detectedTools).protectedGlobs, pluginBinding)}`
      );
    } else {
      newImports.push(importStatement('checkFile', 'eslint-plugin-check-file'));
      newEntries.push(checkFileEntry(convention, resolveFramework(detectedTools).protectedGlobs));
    }
    if (hasPrettier && !existing.includes('eslint-config-prettier')) {
      newImports.unshift(importStatement('prettierConfig', 'eslint-config-prettier'));
      newEntries.push('prettierConfig');
    }
    if (newEntries.length === 0) return [];

    if (newImports.length > 0) {
      existing = `${newImports.join('\n')}\n${existing}`;
    }

    // AST-based injection (not a regex/text splice) so it survives whatever
    // shape the config's array is in — a direct `export default [...]`, one
    // wrapped in a helper call like `defineConfig([...])`, or (as
    // create-next-app itself now generates) assigned to a variable first and
    // exported separately.
    const project = new Project({ useInMemoryFileSystem: true });
    const sourceFile = project.createSourceFile(fullPath, existing);
    const configArray = findConfigArray(sourceFile);

    if (configArray) {
      for (const entry of newEntries) configArray.addElement(entry);
      const formatted = await formatCode(sourceFile.getFullText(), 'babel');
      return [[existingFlat, formatted]];
    }

    consola.warn(
      `Could not inject into ${existingFlat} — add these entries manually:\n${newEntries.join('\n')}`
    );
    return [];
  }

  // Check for a legacy .eslintrc.* — warn and skip
  const existingLegacy = await findExistingConfig(projectDir, [
    '.eslintrc.js',
    '.eslintrc.cjs',
    '.eslintrc.mjs',
    '.eslintrc.json',
    '.eslintrc.yaml',
    '.eslintrc.yml',
    '.eslintrc',
  ]);
  if (existingLegacy) {
    consola.warn(
      `Found legacy ESLint config (${existingLegacy}). Migrate to eslint.config.mjs (flat config) to use volt-fast's ESLint setup.`
    );
    return [];
  }

  // No existing config — generate fresh: shared base, then the framework's
  // own rules, then TypeScript, Prettier, and the filename convention.
  const framework = resolveFramework(detectedTools);
  const hasReact = detectedTools.includes('react');
  const contribution = framework.eslint({ hasTs, hasPrettier, hasReact });
  const isReact = framework.ui === 'react' || hasReact;

  const importLines: string[] = [
    "import js from '@eslint/js';",
    ...contribution.imports,
    "import checkFile from 'eslint-plugin-check-file';",
  ];
  // UI frameworks run in the browser: without its globals, `no-undef` flags
  // `window`/`document` in plain JS and component files.
  const browser = framework.ui !== null || hasReact;
  if (browser) importLines.push("import globals from 'globals';");
  if (hasTs) importLines.push("import tseslint from 'typescript-eslint';");
  if (hasPrettier)
    importLines.push("import prettierConfig from 'eslint-config-prettier';");

  // Framework entries go after the TypeScript rules: the Astro, Vue, and
  // Svelte presets set their own parser for their component files, and
  // typescript-eslint's base config (which sets its parser globally) would
  // otherwise override it.
  // Global ignores first: the framework's build output is never source.
  const ignores = [...framework.outputDirs.map((dir) => `${dir}/**`), ...framework.lintIgnores];
  const configEntries: string[] = [
    `{ ignores: [${ignores.map((glob) => `'${glob}'`).join(', ')}] }`,
    'js.configs.recommended',
  ];
  if (browser) configEntries.push('{ languageOptions: { globals: { ...globals.browser } } }');
  if (hasTs) configEntries.push('...tseslint.configs.recommended');
  configEntries.push(...contribution.entries);
  if (hasPrettier) configEntries.push('prettierConfig');

  // Only rules that need no type information are enabled, so no
  // `parserOptions.projectService`: type-aware parsing would make ESLint
  // slower and fail on every file outside a tsconfig (vitest.config.ts,
  // tests, root config files) for no benefit.
  if (isReact) configEntries.push(`{ settings: { react: { version: 'detect' } } }`);

  configEntries.push(checkFileEntry(convention, framework.protectedGlobs));

  const configContent = await formatCode(
    `${importLines.join('\n')}

/** @type {import('eslint').Linter.Config[]} */
export default [
  ${configEntries.join(',\n  ')},
];
`
  );

  return [['eslint.config.mjs', configContent]];
}
