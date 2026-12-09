import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from '@effect/vitest';

const bridgePath = fileURLToPath(new URL('../build/ngspice-bridge', import.meta.url));

it('exits successfully when stdin reaches end of input', () => {
  const result = spawnSync(bridgePath, [], { encoding: 'utf8', input: '' });

  expect(result.status).toBe(0);
});

it('reports a stdin read error and exits unsuccessfully', () => {
  const folder = mkdtempSync(join(tmpdir(), 'secondbench-bridge-test-'));
  const inputDescriptor = openSync(folder, 'r');

  try {
    const result = spawnSync(bridgePath, [], {
      encoding: 'utf8',
      stdio: [inputDescriptor, 'pipe', 'pipe'],
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/ngspice-bridge: cannot read stdin:/);
  } finally {
    closeSync(inputDescriptor);
    rmSync(folder, { recursive: true, force: true });
  }
});
