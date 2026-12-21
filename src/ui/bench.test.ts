import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import examples from '../../boards/gm702b/examples.json';
import board from '../../boards/gm702b/front.json';
import { bench, drawBoard, measureBoardArea } from './bench.ts';

const settings = {
  net: '',
  mode: 'Top',
  linked: true,
  lighting: { brightness: 100, reflection: 80, angle: 0 },
} as const;

const status = HtmlLocator.role('status');

describe('Bench', () => {
  it.effect('shows the board area size once it is measured', () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [] });
      const size = { width: 800, height: 600 };

      scene
        .expect(status)
        .toHaveText('Measuring the board area.')
        .expectMount(measureBoardArea())
        .expectMount(drawBoard({ ...settings, fit: 0, probe: null }))
        .mounted(measureBoardArea, size)
        .expect(status)
        .toHaveText('Board area: 800 by 600 pixels.');
    }),
  );
});

it.effect('keeps the physical contact when inspecting another part', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const { ring, sensor } = examples;
    const probe = { ...ring, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
      .mounted(drawBoard, { x: sensor.x, y: sensor.y, padId: null, inspect: true, lift: false })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(new RegExp(sensor.value, 'u'));
  }),
);

it.effect('preserves a raised probe when switching between views', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const probe = { ...examples.lead, z: 0.18 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
      .click(HtmlLocator.role('button', { name: '3D' }))
      .expectMount(drawBoard({ ...settings, mode: '3D', fit: 0, probe }))
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .expectMount(drawBoard({ ...settings, mode: 'Boardview', fit: 0, probe }));
  }),
);

it.effect('toggles view sync without changing the active view', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const toggle = HtmlLocator.role('button', { name: 'Sync Top and Boardview' });
    const initial = { ...settings, fit: 0, probe: null };

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard(initial))
      .click(toggle)
      .expectMount(drawBoard({ ...initial, linked: false }))
      .click(toggle)
      .expectMount(drawBoard(initial));
  }),
);
