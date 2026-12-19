/**
 * Commands that behave the same under every package manager. `npm lint`
 * is not `npm run lint` (npm rejects it), and `pnpx` downloads a package
 * instead of running the installed one, so these must not be guessed.
 */

/** Runs a package.json script: `npm run lint`, `pnpm run lint`, `yarn lint`, `bun run lint`. */
export function runScriptCommand(pm: string, script: string): string {
  if (pm === 'yarn') return `yarn ${script}`;
  if (pm === 'pnpm' || pm === 'bun') return `${pm} run ${script}`;
  return `npm run ${script}`;
}

/** Runs a binary installed in node_modules, never downloading it. */
export function execLocalArgs(pm: string, bin: string): [string, ...string[]] {
  if (pm === 'pnpm') return ['pnpm', 'exec', bin];
  if (pm === 'yarn') return ['yarn', bin];
  if (pm === 'bun') return ['bun', 'x', '--no-install', bin];
  return ['npx', '--no', '--', bin];
}

/** {@link execLocalArgs} as a shell command, for hook files. */
export function execLocalCommand(pm: string, bin: string): string {
  return execLocalArgs(pm, bin).join(' ');
}

/** `husky` run as a command (at the start, or after `&&`, `||`, `;`, `|`
 * or `(`, optionally through a runner), not the word inside a message. */
const HUSKY_COMMAND = /(?:^|&&|\|\||[;|(])\s*(?:(?:npx|bunx|pnpm\s+exec|yarn|bun\s+x)\s+(?:--\S+\s+)*)?husky(?:\s|$|[;&|)])/;

/** The "prepare" script with `husky` added, so hooks install after every
 * `install`. Grouped so `a || b` in an existing script still runs husky. */
export function prepareWithHusky(current: string | undefined): string {
  if (!current?.trim()) return 'husky';
  if (HUSKY_COMMAND.test(current)) return current;
  return /\|\||&&|;/.test(current) ? `(${current}) && husky` : `${current} && husky`;
}
