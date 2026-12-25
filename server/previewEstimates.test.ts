import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { expect, it, vi } from '@effect/vitest';
import { ConfigProvider, Effect, Layer } from 'effect';

import { Answers } from './estimates/answers.ts';
import { localEstimator } from './previewEstimates.ts';

const estimate = { fitted: false, confidence: 0.7 } as const;

it('finds the saved answers even if the spending limit cannot be read', async () => {
  const state = mkdtempSync(tmpdir() + '/estimates-');
  const settings = ConfigProvider.layer(ConfigProvider.fromUnknown({ XDG_STATE_HOME: state }));

  try {
    await Effect.runPromise(
      Answers.pipe(
        Effect.flatMap(({ keep }) => keep('chip', { estimate })),
        Effect.provide(Answers.layer.pipe(Layer.provide(settings))),
      ),
    );

    vi.stubEnv('SECONDBENCH_AI_KEY', 'fake');
    vi.stubEnv('SECONDBENCH_AI_DAILY_LIMIT', 'five');
    vi.stubEnv('XDG_STATE_HOME', state);

    expect(await localEstimator.look([{ package: 'Lab:Chip', part: 'chip' }])).toEqual({
      estimates: [{ package: 'Lab:Chip', ...estimate }],
      left: 0,
    });
  } finally {
    vi.unstubAllEnvs();
    rmSync(state, { recursive: true });
  }
});
