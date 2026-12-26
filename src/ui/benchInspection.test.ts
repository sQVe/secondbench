import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { Component } from 'effect/ui';
import { HtmlCommand } from 'effect/ui/html';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import board from '../../boards/ap3012k/board.json';
import pack from '../../boards/ap3012k/pack.json';
import type { PlayerBench } from '../core/api.ts';
import type { BenchState } from '../core/bench.ts';
import { bench, drawBoard, measureBoardArea } from './bench.ts';
import { SendAction } from './repair.ts';

const lifted = { red: null, black: null };

const settings = {
  net: '',
  mode: 'Microscope',
  linked: true,
  back: false,
  fit: 0,
  lighting: { brightness: 100, reflection: 80, angle: 0 },
  leads: lifted,
  removedParts: [],
} as const;

const settled = (confirmed: Partial<PlayerBench>): BenchState => ({
  confirmed: {
    caseId: 'ap3012k/case',
    board: 'ap3012k',
    title: 'No 5 V',
    complaint: 'Nothing works.',
    sequence: 1,
    isPowered: false,
    meterMode: 'volts',
    leads: lifted,
    removedParts: [],
    fittedParts: [],
    reading: null,
    finish: null,
    ...confirmed,
  },
  pending: [],
  isConnected: true,
  isClosed: false,
  problem: null,
});

const boost = board.parts;
const coilSide = 'Net-(D2-A)';

const padOf = (name: string, number: string) => {
  const found = boost
    .find((part) => part.reference === name)
    ?.pads.find((pad) => pad.number === number);

  if (!found) {
    throw new Error('Missing fixture');
  }

  return { back: false, x: found.x, y: found.y, z: 0, padId: found.id };
};

const connections = HtmlLocator.role('group', { name: 'Connections' });

const openBoost = Effect.fnUntraced(function* (state: BenchState) {
  const scene = yield* HtmlScene.make(bench, {
    board,
    estimatedVolts: pack.estimatedVolts,
    choices: [],
    isRepair: true,
  });

  return scene.expectMount(measureBoardArea()).loaded('repair', state);
});

it.effect('inspecting a pad explains its part and lights what shares its copper', () =>
  Effect.gen(function* () {
    const scene = yield* openBoost(settled({}));
    const coilPads = HtmlLocator.role('button', { name: /^Pad 2/u });
    const outputPads = HtmlLocator.role('button', { name: /^Pad 1/u });

    scene
      .mounted(drawBoard, { ...padOf('D2', '2'), inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectNone()
      .expectMount(drawBoard({ ...settings, net: coilSide }))
      .expect(HtmlLocator.role('heading', { name: 'D2 · diode (marked CE)' }))
      .toHaveText(/D2/u)
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Lets current through in one direction only/u)
      .expect(coilPads)
      .toHaveText('Pad 2Joined to L1 (coil) and U5 (step-up converter chip)')
      .expect(coilPads)
      .toHaveAttribute('aria-pressed', 'true')
      .click(outputPads)
      .expectMount(drawBoard({ ...settings, net: '5V' }))
      .expect(coilPads)
      .toHaveAttribute('aria-pressed', 'false')
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/^(?!.*Net-\(D2-A\)).*$/u);
  }),
);

it.effect('placing a lead lights nothing until its connections are asked for', () =>
  Effect.gen(function* () {
    const scene = yield* openBoost(settled({}));
    const red = padOf('D2', '2');
    const placed = { ...lifted, red };
    const redConnections = HtmlLocator.role('button', { name: 'Show red connections' });

    scene
      .expect(redConnections)
      .toBeDisabled()
      .mounted(drawBoard, { ...red, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .expectMount(drawBoard({ ...settings, leads: placed }))
      .expect(connections)
      .toBeAbsent()
      .click(redConnections)
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectNone()
      .expectMount(drawBoard({ ...settings, net: coilSide, leads: placed }))
      .expect(connections)
      .toHaveText(/L1 \(coil\) and U5/u);
  }),
);

it.effect('the state of a repair changes nothing about its connections', () =>
  Effect.gen(function* () {
    const scene = yield* openBoost(settled({}));
    const changed = settled({ sequence: 5, isPowered: true, removedParts: ['L1'] });
    const text = 'Pad 2Joined to L1 (coil) and U5 (step-up converter chip)';

    scene
      .mounted(drawBoard, { ...padOf('D2', '2'), inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(HtmlLocator.role('button', { name: /^Pad 2/u }))
      .toHaveText(text)
      .loaded('repair', changed)
      .expect(HtmlLocator.role('button', { name: /^Pad 2/u }))
      .toHaveText(text);
  }),
);

it.effect('shows the working voltage to ground for the selected connection', () =>
  Effect.gen(function* () {
    const scene = yield* openBoost(settled({}));

    scene
      .mounted(drawBoard, { ...padOf('D2', '2'), inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(connections)
      .toHaveText(/^Working board · Pad 2\s*3[.]30 V to ground \(estimated\)/u)
      .click(HtmlLocator.role('button', { name: /^Pad 1/u }))
      .expect(connections)
      .toHaveText(/^Working board · Pad 1\s*5[.]04 V to ground \(estimated\)/u);
  }),
);

it.effect('explains why a lead on the body cannot show connections', () =>
  Effect.gen(function* () {
    const scene = yield* openBoost(settled({}));
    const red = HtmlLocator.role('button', { name: 'Show red connections' });
    const black = HtmlLocator.role('button', { name: 'Show black connections' });
    const actions = HtmlLocator.role('group', { name: 'Show connections' });
    const body = { ...padOf('D2', '2'), padId: null };

    scene
      .mounted(drawBoard, { ...body, inspect: false, lift: null })
      .expect(red)
      .toBeDisabled()
      .expect(black)
      .toBeDisabled()
      .expect(actions)
      .toHaveText(/Place each lead on exposed metal/u)
      .mounted(drawBoard, { ...padOf('D2', '2'), inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .expect(actions)
      .toHaveText(/Place the black lead on exposed metal/u)
      .expect(black)
      .toBeDisabled();
  }),
);
