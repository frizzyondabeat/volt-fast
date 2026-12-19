import { describe, expect, it } from 'vitest';
import { execLocalCommand, prepareWithHusky, runScriptCommand } from '../../src/utils/package-manager-commands.js';

describe('runScriptCommand', () => {
  it.each([
    ['npm', 'npm run lint'],
    ['pnpm', 'pnpm run lint'],
    ['yarn', 'yarn lint'],
    ['bun', 'bun run lint'],
  ])('%s -> %s', (pm, command) => {
    expect(runScriptCommand(pm, 'lint')).toBe(command);
  });
});

describe('execLocalCommand', () => {
  it.each([
    ['npm', 'npx --no -- commitlint'],
    ['pnpm', 'pnpm exec commitlint'],
    ['yarn', 'yarn commitlint'],
    ['bun', 'bun x --no-install commitlint'],
  ])('%s -> %s', (pm, command) => {
    expect(execLocalCommand(pm, 'commitlint')).toBe(command);
  });
});

describe('prepareWithHusky', () => {
  it.each([
    [undefined, 'husky'],
    ['', 'husky'],
    ['husky', 'husky'],
    ['husky install', 'husky install'],
    ['svelte-kit sync', 'svelte-kit sync && husky'],
    ["svelte-kit sync || echo ''", "(svelte-kit sync || echo '') && husky"],
    ['nuxt prepare; husky', 'nuxt prepare; husky'],
    ['npx husky', 'npx husky'],
    ['echo "Preparing husky hooks"', 'echo "Preparing husky hooks" && husky'],
    ['husky-like-tool', 'husky-like-tool && husky'],
  ])('%j -> %j', (current, expected) => {
    expect(prepareWithHusky(current)).toBe(expected);
  });
});
