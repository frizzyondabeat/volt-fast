import { resolveFramework } from '../frameworks/index.js';

/**
 * Computes the list of packages to install given the user's selected tools
 * and the project's auto-detected toolchain.
 *
 * Pure function — no I/O, fully unit-testable.
 */
export function calculateDependencies(
  selectedTools: string[],
  detectedTools: string[]
): string[] {
  const framework = resolveFramework(detectedTools);
  const deps: string[] = [];

  if (selectedTools.includes('tailwind')) {
    deps.push('tailwindcss', ...framework.tailwind.packages);
  }

  if (selectedTools.includes('eslint')) {
    const hasTs = detectedTools.includes('typescript');
    const hasPrettier = selectedTools.includes('prettier');
    const contribution = framework.eslint({
      hasTs,
      hasPrettier,
      hasReact: detectedTools.includes('react'),
    });
    deps.push(
      // Pinned below eslint@10: eslint-plugin-react's latest release
      // (7.37.5) declares a peerDependency ceiling of eslint@^9.7 and
      // crashes at lint-time on eslint@10 (removed `context.getFilename()`).
      // Bump this once eslint-plugin-react ships v10 support.
      'eslint@^9',
      // Same major as eslint: @eslint/js@10 requires eslint@^10, and npm
      // refuses the install (ERESOLVE) when the two disagree.
      '@eslint/js@^9',
      ...contribution.packages,
      'eslint-plugin-check-file'
    );
    if (framework.ui !== null || detectedTools.includes('react')) deps.push('globals');
    if (hasTs) deps.push('typescript-eslint');
    if (hasPrettier) deps.push('eslint-config-prettier');
  }

  if (selectedTools.includes('prettier')) {
    deps.push('prettier', '@trivago/prettier-plugin-sort-imports', ...framework.prettier.plugins);
    if (
      selectedTools.includes('tailwind') ||
      detectedTools.includes('tailwind')
    ) {
      deps.push('prettier-plugin-tailwindcss');
    }
  }

  if (selectedTools.includes('husky')) {
    deps.push('husky');
  }

  if (selectedTools.includes('commitlint')) {
    deps.push('@commitlint/cli', '@commitlint/config-conventional');
  }

  return [...new Set(deps)];
}
