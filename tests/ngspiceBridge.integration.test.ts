import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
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
  const launcherPath = join(folder, 'partial-read-failure');

  try {
    const launcherSourcePath = fileURLToPath(
      new URL('./fixtures/partialReadFailure.c', import.meta.url),
    );

    const compileLauncher = spawnSync(
      'cc',
      ['-std=c11', '-Wall', '-Wextra', '-Werror', '-o', launcherPath, launcherSourcePath],
      { encoding: 'utf8' },
    );

    expect(compileLauncher.status).toBe(0);

    const result = spawnSync(launcherPath, [bridgePath]);

    expect(result.status).toBeGreaterThan(0);
    expect(result.stderr.toString()).toMatch(/ngspice-bridge: cannot read stdin:/);
    expect(frameKinds(result.stdout)).not.toContain(5);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
