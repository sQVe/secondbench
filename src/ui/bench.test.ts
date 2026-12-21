import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import examples from '../../boards/gm702b/examples.json';
import board from '../../boards/gm702b/front.json';
import { bench, drawBoard, measureBoardArea } from './bench.ts';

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
        .expectMount(drawBoard({ fit: 0, probe: null }))
        .mounted(measureBoardArea, size)
        .expect(status)
        .toHaveText('Board area: 800 by 600 pixels.');
    }),
  );
});

it.effect('keeps the physical contact when inspecting another part', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const { ring: probe, sensor } = examples;

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .expectMount(drawBoard({ fit: 0, probe }))
      .mounted(drawBoard, { x: sensor.x, y: sensor.y, padId: null, inspect: true, lift: false })
      .expectMount(drawBoard({ fit: 0, probe }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(new RegExp(sensor.value, 'u'));
  }),
);
