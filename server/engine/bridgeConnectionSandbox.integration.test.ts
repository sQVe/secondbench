import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, FileSystem } from 'effect';

import { connectBridge } from './bridgeConnection.ts';
import type { BridgeSettings } from './bridgeConnection.ts';

const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));

// A system library folder the sandbox mounts on this host: `/usr/lib` on FHS distributions, the
// store on NixOS.
const systemFolder =
  ['/usr/lib', '/nix/store', '/lib64', '/lib'].find((folder) => existsSync(folder)) ?? '/usr/lib';

const outsideDeck = ['outside', 'Vsupply top 0 5', 'Rload top 0 1k', '.end', ''].join('\n');

const bridgeSettings = (sandbox: boolean): BridgeSettings => ({
  command: [bridgePath],
  timeout: '10 seconds',
  searchPath: process.env['PATH'] ?? '/usr/bin:/bin',
  sandbox,
});

// ngspice splits a `source` path at spaces and does not strip quotes, so the outside deck goes
// under `/tmp` instead of a TMPDIR that may hold a space.
const writeOutsideDeck = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;

  const folder = yield* fileSystem.makeTempDirectoryScoped({
    directory: '/tmp',
    prefix: 'secondbench-outside-',
  });

  const file = join(folder, 'outside.cir');

  yield* fileSystem.writeFileString(file, outsideDeck);

  return file;
});

const sourceOutsideDeck = (sandbox: boolean) =>
  Effect.gen(function* () {
    const file = yield* writeOutsideDeck;
    const bridge = yield* connectBridge(bridgeSettings(sandbox));

    return yield* bridge.request(`command source ${file}`);
  });

// ngspice's `write` command saves the current plot, so it shows where a sandboxed bridge may write.
const writeRawFile = (target: string) =>
  Effect.gen(function* () {
    const bridge = yield* connectBridge(bridgeSettings(true));

    yield* bridge.writeDeck(outsideDeck);
    yield* bridge.request('command source circuit.cir');
    yield* bridge.request('command op');

    return yield* bridge.request(`command write ${target}`);
  });

describe('the bridge sandbox', () => {
  it.effect('lets a sandboxed bridge write scratch files to its own temp folder', () =>
    Effect.gen(function* () {
      const reply = yield* writeRawFile('/tmp/scratch.raw');

      expect(reply.output.join('\n')).toContain('binary raw file "/tmp/scratch.raw"');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(['/work', systemFolder, '/', '/dev'].map((folder) => join(folder, 'scratch.raw')))(
    'stops a sandboxed bridge from writing to %s',
    (target) =>
      Effect.gen(function* () {
        const reply = yield* writeRawFile(target);

        expect(reply.output).toContain(`stderr ${target}: Read-only file system`);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('lets an unsandboxed bridge read a deck outside its session folder', () =>
    Effect.gen(function* () {
      const reply = yield* sourceOutsideDeck(false);

      expect(reply.output.join('\n')).toContain('outside');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('stops a sandboxed bridge from reading a deck outside its session folder', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(sourceOutsideDeck(true));

      expect(error).toMatchObject({ _tag: 'EngineExited' });

      expect(error).toHaveProperty(
        'diagnostics',
        expect.stringContaining('outside.cir: No such file or directory'),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
