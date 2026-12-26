import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from '@effect/vitest';

import { localEstimator } from './previewEstimates.ts';

const said = { what: 'chip', fitted: true, kind: 'chip', w: 5, h: 4, opposite: false, conf: 0.9 };

const done = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  total_cost_usd: 0.01,
  structured_output: said,
};

/** Prints an answer, but only if the command did not get the key of its owner. */
const script = `#!/bin/sh
[ -z "$ANTHROPIC_API_KEY" ] && echo '${JSON.stringify(done)}'
`;

it('asks through the command without a key and keeps the answer', async () => {
  const state = mkdtempSync(join(tmpdir(), 'command-'));
  const command = join(state, 'command');
  const parts = [{ package: 'Lab:Chip', part: '{"value":"LM358"}' }];

  writeFileSync(command, script, { mode: 0o700 });

  try {
    vi.stubEnv('SECONDBENCH_AI_COMMAND', command);
    vi.stubEnv('SECONDBENCH_AI_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'private');
    vi.stubEnv('XDG_STATE_HOME', state);

    const { signal } = new AbortController();
    const answered = await localEstimator.estimate(parts, signal);

    expect(answered).toMatchObject({ sent: 1, estimates: [{ package: 'Lab:Chip', width: 5 }] });
    expect(answered.stopped).toBeUndefined();

    expect(await localEstimator.look(parts)).toMatchObject({
      estimates: [{ package: 'Lab:Chip', width: 5 }],
      left: 0,
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(state, { recursive: true });
  }
});
