import { spawnSync } from 'node:child_process';
import {
  constants as fsConstants,
  closeSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from '@effect/vitest';

const bridgePath = fileURLToPath(new URL('../build/ngspice-bridge', import.meta.url));

const frameKinds = (frames: Buffer): number[] => {
  const kinds: number[] = [];
  let offset = 0;

  while (offset < frames.length) {
    const payloadLength = frames.readUInt32LE(offset);

    kinds.push(frames.readUInt8(offset + 4));
    offset += 5 + payloadLength;
  }

  return kinds;
};

it('answers a final request and exits successfully at normal end of input', () => {
  const result = spawnSync(bridgePath, [], {
    input: 'command version -s',
  });

  expect(result.status).toBe(0);
  expect(frameKinds(result.stdout)).toContain(4);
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
  const inputPath = join(folder, 'stdin');
  const launcherPath = join(folder, 'nonblocking-stdin');
  let inputDescriptor: number | undefined;

  try {
    const launcherSourcePath = fileURLToPath(
      new URL('./fixtures/nonblockingStdin.c', import.meta.url),
    );
    const compileLauncher = spawnSync(
      'cc',
      ['-std=c11', '-Wall', '-Wextra', '-Werror', '-o', launcherPath, launcherSourcePath],
      { encoding: 'utf8' },
    );

    expect(compileLauncher.status).toBe(0);

    const fifo = spawnSync('mkfifo', [inputPath]);

    expect(fifo.status).toBe(0);

    inputDescriptor = openSync(inputPath, fsConstants.O_RDWR);
    writeSync(inputDescriptor, 'command quit');

    const result = spawnSync(launcherPath, [bridgePath], {
      stdio: [inputDescriptor, 'pipe', 'pipe'],
    });

    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr.toString()).toMatch(/ngspice-bridge: cannot read stdin:/);
    expect(frameKinds(result.stdout)).not.toContain(5);
  } finally {
    if (inputDescriptor !== undefined) {
      closeSync(inputDescriptor);
    }

    rmSync(folder, { recursive: true, force: true });
  }
});
