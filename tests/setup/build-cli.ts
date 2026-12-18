/** Vitest globalSetup: compiles the CLI once into a cache directory so the
 * end-to-end tests can spawn it as a real process (non-TTY stdin, real
 * exit codes) without depending on a prior `pnpm build`. */
import { execFileSync } from 'child_process';
import path from 'path';

export const CLI_TEST_OUT_DIR = path.resolve('node_modules/.cache/volt-fast-cli-test');

export default function setup(): void {
  execFileSync(
    process.execPath,
    [path.resolve('node_modules/typescript/bin/tsc'), '--project', 'tsconfig.json', '--outDir', CLI_TEST_OUT_DIR],
    { stdio: 'inherit' }
  );
}
