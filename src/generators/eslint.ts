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

/** Splits framework entries into presets (anything that is not an object
 * literal, e.g. `reactPlugin.configs.flat.recommended`) and object-literal
 * blocks (`{ plugins: ... }`, `{ ignores: ... }`), keeping each group's
 * order. Presets are placed before the TypeScript rules, blocks after. */
function splitFrameworkEntries(entries: string[]): [string[], string[]] {
  const presets: string[] = [];
  const blocks: string[] = [];
  for (const entry of entries) (entry.trimStart().startsWith('{') ? blocks : presets).push(entry);
  return [presets, blocks];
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

    const newImports: string[] = [
      importStatement('checkFile', 'eslint-plugin-check-file'),
    ];
    const newEntries: string[] = [
      `{ plugins: { 'check-file': checkFile }, rules: { 'check-file/filename-naming-convention': ['error', { '**/*': '${convention}' }, { ignoreMiddleExtensions: true }] } }`,
    ];
    if (hasPrettier && !existing.includes('eslint-config-prettier')) {
      newImports.unshift(importStatement('prettierConfig', 'eslint-config-prettier'));
      newEntries.push('prettierConfig');
    }

    const missingImports = newImports.filter((imp) => !existing.includes(imp));
    if (missingImports.length > 0) {
      existing = `${missingImports.join('\n')}\n${existing}`;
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
  if (hasTs) importLines.push("import tseslint from 'typescript-eslint';");
  if (hasPrettier)
    importLines.push("import prettierConfig from 'eslint-config-prettier';");

  // Framework entries that are plain `{ ignores }` / plugin blocks go after
  // the TypeScript rules; preset configs go before them so TypeScript can
  // refine them.
  const configEntries: string[] = ['js.configs.recommended'];
  const [presetEntries, laterEntries] = splitFrameworkEntries(contribution.entries);
  configEntries.push(...presetEntries);
  if (hasTs) configEntries.push('...tseslint.configs.recommended');
  configEntries.push(...laterEntries);
  if (hasPrettier) configEntries.push('prettierConfig');

  // `projectService: true` alone requires every linted file to belong to a
  // tsconfig project — root-level config files never do (eslint.config.mjs,
  // postcss.config.mjs, etc. are outside any tsconfig's `include`), which
  // otherwise throws a parsing error the moment ESLint lints them.
  // `allowDefaultProject` opts such files into a non-type-aware fallback
  // lint pass instead of crashing; `tsconfigRootDir` makes the glob resolve
  // relative to this file regardless of ESLint's cwd. Deliberately excludes
  // `.ts`/`.mts` — a `.ts` config file (e.g. next.config.ts) is typically
  // already covered by the tsconfig's own `**/*.ts` include, and
  // typescript-eslint errors if a file matches both real project and
  // fallback (verified against a real create-next-app project).
  const settingsParts: string[] = [];
  if (isReact) settingsParts.push(`settings: { react: { version: 'detect' } }`);
  if (hasTs) {
    settingsParts.push(
      `languageOptions: { parserOptions: { projectService: { allowDefaultProject: ['*.config.js', '*.config.mjs', '*.config.cjs'] }, tsconfigRootDir: import.meta.dirname } }`
    );
  }
  if (settingsParts.length > 0) configEntries.push(`{ ${settingsParts.join(', ')} }`);

  configEntries.push(
    `{ plugins: { 'check-file': checkFile }, rules: { 'check-file/filename-naming-convention': ['error', { '**/*': '${convention}' }, { ignoreMiddleExtensions: true }] } }`
  );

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
