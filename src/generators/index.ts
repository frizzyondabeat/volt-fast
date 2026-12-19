export { generateCommitlintConfig } from './commitlint.js';
export { generateEslintConfig } from './eslint.js';
export { generateHuskyConfig, needsLintStaged } from './husky.js';
export { generatePrettierConfig } from './prettier.js';
export { generateTailwindConfig } from './tailwind.js';
export { generateTestConfig } from './test-setup.js';
export type { TestGeneratorOptions } from './test-setup.js';
export type {
  FilenameConvention,
  GeneratorFunction,
  GeneratorOptions,
  GeneratorSettings,
  HuskySettings,
} from './types.js';
