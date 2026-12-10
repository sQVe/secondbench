import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from '@effect/vitest';

import { readBridgeFrames } from '../server/engine/bridgeFrame.ts';

const bridgePath = fileURLToPath(new URL('../build/ngspice-bridge', import.meta.url));

const completeBridgeFrames = (bytes: Uint8Array) => {
  const result = readBridgeFrames(bytes);

  if (result._tag === 'malformed') {
    throw new Error(result.reason);
  }

  if (result.rest.length > 0) {
    throw new Error('The bridge ended inside a frame.');
  }

  return result.frames;
};

it('answers a final request and exits successfully at normal end of input', () => {
  const result = spawnSync(bridgePath, [], {
    input: 'command version -s',
  });

  expect(result.status).toBe(0);

  const responseFrames = completeBridgeFrames(result.stdout).filter(
    (frame) => frame._tag === 'done' || frame._tag === 'exit',
  );

  expect(responseFrames).toEqual([{ _tag: 'done', status: 0 }]);
});

it('reassembles a valid request split across multiple stdin writes', async () => {
  const child = spawn(bridgePath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const chunks: Buffer[] = [];
  let sawHandshake = false;
  let resolveHandshake: (() => void) | undefined;

  const handshakeDone = new Promise<void>((resolve) => {
    resolveHandshake = resolve;
  });

  child.stdout.on('data', (chunk: Buffer) => {
    chunks.push(chunk);

    if (!sawHandshake) {
      const read = readBridgeFrames(Buffer.concat(chunks));

      if (read._tag === 'read' && read.frames.some((frame) => frame._tag === 'done')) {
        sawHandshake = true;
        resolveHandshake?.();
      }
    }
  });

  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });

  child.stdin.write('command version -s\n');
  await handshakeDone;

  const splitDelayMilliseconds = 30;

  child.stdin.write('command ver');

  await new Promise((resolve) => {
    setTimeout(resolve, splitDelayMilliseconds);
  });

  child.stdin.write('sion -s\n');

  // Exceeds the bridge's 4096-byte stdin buffer so the line spans multiple read() calls.
  const longUnknownRequest = `noop ${'a'.repeat(5000)}\n`;

  child.stdin.write(longUnknownRequest);
  child.stdin.end('command version -s\n');

  const status = await exited;

  const responseFrames = completeBridgeFrames(Buffer.concat(chunks)).filter(
    (frame) => frame._tag === 'done' || frame._tag === 'exit',
  );

  expect(status).toBe(0);

  expect(responseFrames).toEqual([
    { _tag: 'done', status: 0 },
    { _tag: 'done', status: 0 },
    { _tag: 'done', status: -1 },
    { _tag: 'done', status: 0 },
  ]);
});

it('reports a stdin read error and exits unsuccessfully', () => {
  const inputDescriptor = openSync(tmpdir(), 'r');

  try {
    const result = spawnSync(bridgePath, [], {
      encoding: 'utf8',
      stdio: [inputDescriptor, 'pipe', 'pipe'],
    });

    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr).toMatch(/ngspice-bridge: cannot read stdin:/);
  } finally {
    closeSync(inputDescriptor);
  }
});

it('rejects a partial request when stdin fails before the line ends', () => {
  const folder = mkdtempSync(join(tmpdir(), 'secondbench-bridge-test-'));
  const launcherPath = join(folder, 'partial-read-failure');

  try {
    const launcherSourcePath = fileURLToPath(
      new URL('./fixtures/partialReadFailure.c', import.meta.url),
    );

    const compileLauncher = spawnSync(
      'cc',
      [
        '-std=c11',
        '-D_POSIX_C_SOURCE=200809L',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-o',
        launcherPath,
        launcherSourcePath,
      ],
      { encoding: 'utf8' },
    );

    expect(compileLauncher.status).toBe(0);

    const result = spawnSync(launcherPath, [bridgePath]);

    expect(result.status).toBe(2);
    expect(result.stderr.toString()).toMatch(/ngspice-bridge: cannot read stdin:/);

    const responseFrames = completeBridgeFrames(result.stdout).filter(
      (frame) => frame._tag === 'done' || frame._tag === 'exit',
    );

    expect(responseFrames).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
