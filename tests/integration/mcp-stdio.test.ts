/**
 * End-to-end contract for the compiled MCP server over stdio: stdout carries
 * only JSON-RPC messages (log lines from the generators go to stderr), and
 * plans use each framework's own conventions.
 */
import { spawnSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI_TEST_OUT_DIR } from '../setup/build-cli.js';

const SERVER = path.join(CLI_TEST_OUT_DIR, 'mcp-server.js');
const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.removeSync(dir);
});

function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-fast-mcp-'));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) fs.outputFileSync(path.join(dir, file), content);
  return dir;
}

/** Sends `initialize` plus one tool call and returns every stdout line. */
function callTool(name: string, args: Record<string, unknown>): string[] {
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } },
  ]
    .map((m) => JSON.stringify(m))
    .join('\n');
  // Without the test-runner variables: consola goes quiet in a test
  // environment, which would hide log lines written to the wrong stream.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(VITEST|TEST|NODE_ENV|CI)/.test(key))
  );
  const result = spawnSync(process.execPath, [SERVER], {
    input: `${input}\n`,
    encoding: 'utf-8',
    timeout: 30_000,
    env,
  });
  if (result.error) throw result.error;
  return result.stdout.trim().split('\n');
}

const ANGULAR = {
  'package.json': JSON.stringify({ dependencies: { '@angular/core': '^22' }, devDependencies: { '@angular/build': '^22' } }),
  'angular.json': JSON.stringify({
    projects: { app: { projectType: 'application', architect: { test: { builder: '@angular/build:unit-test' } } } },
  }),
  'tsconfig.json': '{}',
};

describe('MCP server over stdio', () => {
  it('writes only JSON-RPC to stdout, even when a generator logs (regression)', () => {
    // The Angular test plan logs that `ng test` already runs Vitest.
    const lines = callTool('plan_test_setup', { projectDir: project(ANGULAR) });
    for (const line of lines) expect(() => JSON.parse(line), line).not.toThrow();
    expect(lines.map((l) => JSON.parse(l).id)).toEqual([1, 2]);
  });

  it("plans Angular tests with the framework's own ng test scripts (regression)", () => {
    const response = JSON.parse(callTool('plan_test_setup', { projectDir: project(ANGULAR) }).at(-1)!);
    const plan = JSON.parse(response.result.content[0].text);
    expect(plan.framework).toBe('angular');
    expect(plan.scripts.test).toBe('ng test');
  });

  it('detects the new frameworks', () => {
    const dir = project({ 'package.json': JSON.stringify({ devDependencies: { '@sveltejs/kit': '^3', svelte: '^5', vite: '^8' } }) });
    const response = JSON.parse(callTool('detect_project', { projectDir: dir }).at(-1)!);
    expect(JSON.parse(response.result.content[0].text)).toMatchObject({ framework: 'sveltekit', frameworkName: 'SvelteKit' });
  });

  it.each([
    ['a relative path', 'some/project', /absolute/],
    ['a folder that does not exist', '/definitely/not/here/volt-fast', /does not exist/],
  ])('rejects %s instead of planning for an empty project', (_label, projectDir, message) => {
    const response = JSON.parse(callTool('detect_project', { projectDir }).at(-1)!);
    const text = JSON.stringify(response);
    expect(text).toMatch(message);
    expect(text).not.toContain('"framework"');
  });

  it('plans lint-staged and the hook commands for the project it inspects (regression)', () => {
    const dir = project({ 'package.json': JSON.stringify({ name: 'x', devDependencies: { eslint: '^9' } }) });
    const response = JSON.parse(
      callTool('plan_setup', {
        projectDir: dir,
        tools: ['husky'],
        settings: {
          huskySettings: {
            enablePreCommit: true,
            enablePrePush: false,
            runFormatOnCommit: false,
            runTestsOnCommit: true,
            runBuildOnPush: false,
            testRunner: 'vitest',
          },
        },
      }).at(-1)!
    );
    const plan = JSON.parse(response.result.content[0].text);
    const text = JSON.stringify(plan);
    expect(text).toContain('lint-staged');
    expect(text).toContain('run test:run');
    // The hook runs test:run, which this project does not have yet.
    expect(text).toContain('\\"test:run\\": \\"vitest run\\"');
  });
});

