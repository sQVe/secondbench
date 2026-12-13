import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, FileSystem } from 'effect';

import { sandboxedInvocation } from './sandbox.ts';

const probeSource = fileURLToPath(new URL('./fixtures/sandboxProbe.c', import.meta.url));
const repositoryFile = fileURLToPath(new URL('../../package.json', import.meta.url));

const runCommand = (executable: string, args: readonly string[]) => {
  const result = spawnSync(executable, args, {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  });

  if (result.status !== 0) {
    throw new Error(`${executable} failed: ${result.stderr}`);
  }

  return result.stdout.split('\n').filter((line) => line !== '');
};

// The probe takes the bridge's place, so it runs with exactly the mounts and namespaces the bridge
// gets, and reports what it could reach.
const probeSandbox = (file: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const buildFolder = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'secondbench-probe-' });

    const sessionFolder = yield* fileSystem.makeTempDirectoryScoped({
      prefix: 'secondbench-session-',
    });

    const probe = join(buildFolder, 'sandboxProbe');

    runCommand('cc', ['-O2', '-std=c11', '-o', probe, probeSource]);

    const { executable, args } = yield* sandboxedInvocation([probe, file], sessionFolder);

    return runCommand(executable, args);
  });

const linesStartingWith = (lines: readonly string[], prefix: string) =>
  lines
    .filter((line) => line.startsWith(`${prefix} `))
    .map((line) => line.slice(prefix.length + 1));

describe('the sandbox', () => {
  it.effect.each([repositoryFile, homedir()])('hides the host path %s', (file) =>
    Effect.gen(function* () {
      const lines = yield* probeSandbox(file);

      expect(linesStartingWith(lines, 'read')).toEqual(['blocked']);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('leaves only the loopback network interface', () =>
    Effect.gen(function* () {
      const lines = yield* probeSandbox(repositoryFile);

      expect(linesStartingWith(lines, 'interface')).toEqual(['lo']);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('refuses a nested user namespace', () =>
    Effect.gen(function* () {
      const lines = yield* probeSandbox(repositoryFile);

      expect(linesStartingWith(lines, 'userns')).toEqual(['blocked']);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('caps the scratch space at 64 MiB', () =>
    Effect.gen(function* () {
      const lines = yield* probeSandbox(repositoryFile);
      const scratchMebibytes = Number(linesStartingWith(lines, 'scratch')[0]);

      expect(scratchMebibytes).toBeGreaterThanOrEqual(60);
      expect(scratchMebibytes).toBeLessThanOrEqual(64);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
