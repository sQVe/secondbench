import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Component } from 'effect/ui';
import { HtmlCommand } from 'effect/ui/html';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import board from '../../boards/gm702b/board.json';
import examples from '../../boards/gm702b/examples.json';
import type { Action, PlayerBench } from '../core/api.ts';
import type { BenchState } from '../core/bench.ts';
import { bench, drawBoard, measureBoardArea } from './bench.ts';
import { SendAction } from './repair.ts';

const settings = {
  net: '',
  mode: 'Microscope',
  linked: true,
  back: false,
  lighting: { brightness: 100, reflection: 80, angle: 0 },
  removedParts: [],
} as const;

const lifted = { red: null, black: null };

const redChoice = HtmlLocator.role('button', { name: 'Red' });
const blackChoice = HtmlLocator.role('button', { name: 'Black' });
const status = HtmlLocator.role('status');

it.effect('inspects a masked pad and highlights its net without landing a probe', () =>
  Effect.gen(function* () {
    const pad = board.parts.flatMap((p) => p.pads).find((p) => p.id === examples.ring.padId);

    if (!pad) {
      throw new Error('Missing fixture');
    }

    const part = {
      x: pad.x,
      y: pad.y,
      reference: 'TP5',
      value: 'SHIELD',
      package: 'Test',
      models: [],
      layout: {
        role: 'unknown',
        dnp: false,
        excludedFromBom: false,
        courtyard: [],
        fabrication: [],
      },
      mounted: true,
      pads: [],
      angle: 0,
      copperOnly: [{ ...pad, number: '3', net: 'RX' }],
    };

    const scene = yield* HtmlScene.make(bench, {
      board: { ...board, parts: [part] },
      choices: [],
      isRepair: false,
    });

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: null, back: false })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectMount(drawBoard({ ...settings, mode: 'Boardview', fit: 0, net: 'RX', leads: lifted }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/TP5 · SHIELD · Pad 3 \/ RX · No assigned mask opening/u);
  }),
);

it.effect('says that a mounting side is estimated and whether a part is fitted is uncertain', () =>
  Effect.gen(function* () {
    const component = {
      x: 8,
      y: 8,
      reference: 'D6',
      footprintId: 'diode',
      package: 'Diode',
      value: 'NS',
      angle: 0,
      models: [],
      mounted: true,
      pads: [],
      fit: { kind: 'chip', evidence: 'opposite-paste', offsetX: 0, offset: 0, width: 2, height: 1 },
    };

    const scene = yield* HtmlScene.make(bench, {
      board: { ...board, markings: [], parts: [], back: { ...board.back, parts: [component] } },
      choices: [],
      isRepair: false,
    });

    const inspector = HtmlLocator.role('complementary');

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .click(HtmlLocator.role('button', { name: 'Back' }))
      .mounted(drawBoard, {
        back: true,
        x: 8,
        y: 8,
        meshRef: 'diode',
        terminal: false,
        padId: null,
        inspect: true,
        lift: null,
      })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(inspector)
      .toHaveText(/Estimated mounting side from paste/u)
      .expect(inspector)
      .toHaveText(/Population uncertain/u);
  }),
);

it.effect('distinguishes a partial module envelope from a resolved package', () =>
  Effect.gen(function* () {
    const part = {
      x: 8,
      y: 8,
      reference: 'U1',
      footprintId: 'module',
      package: 'RF:Module',
      value: 'radio',
      models: [],
      mounted: true,
      pads: [],
      angle: 0,
      fit: { kind: 'neutral', evidence: 'module-rows', offsetX: 0, offset: 0, width: 7, height: 7 },
    };

    const scene = yield* HtmlScene.make(bench, {
      board: { ...board, markings: [], parts: [part] },
      choices: [],
      isRepair: false,
    });

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, {
        back: false,
        x: 8,
        y: 8,
        meshRef: 'module',
        terminal: false,
        padId: null,
        inspect: true,
        lift: null,
      })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Estimated envelope only/u);
  }),
);

describe('Bench', () => {
  it.effect('shows the board area size once it is measured', () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
      const size = { width: 800, height: 600 };

      scene
        .expect(status)
        .toHaveText('Measuring the board area.')
        .expectMount(measureBoardArea())
        .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
        .mounted(measureBoardArea, size)
        .expect(status)
        .toHaveText('Board area: 800 by 600 pixels.');
    }),
  );
});

it.effect('keeps the physical contact when inspecting another part', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const { ring, sensor } = examples;
    const probe = { ...ring, back: false, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { ...lifted, red: probe } }))
      .mounted(drawBoard, {
        back: false,
        x: sensor.x,
        y: sensor.y,
        padId: null,
        inspect: true,
        lift: null,
      })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectMount(drawBoard({ ...settings, fit: 0, net: '', leads: { ...lifted, red: probe } }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(new RegExp(sensor.value, 'u'));
  }),
);

it.effect('preserves a raised probe when switching between views', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const probe = { ...examples.lead, back: false, z: 0.18 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { ...lifted, red: probe } }))
      .click(HtmlLocator.role('button', { name: '3D' }))
      .expectMount(drawBoard({ ...settings, mode: '3D', fit: 0, leads: { ...lifted, red: probe } }))
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .expectMount(
        drawBoard({ ...settings, mode: 'Boardview', fit: 0, leads: { ...lifted, red: probe } }),
      );
  }),
);

it.effect('toggles view sync without changing the active view', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });
    const initial = { ...settings, fit: 0, leads: lifted };

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard(initial))
      .click(toggle)
      .expectMount(drawBoard({ ...initial, linked: false }))
      .click(toggle)
      .expectMount(drawBoard(initial));
  }),
);

it.effect(
  'lifts the handheld probe when flipping a linked view but preserves it for a drawing flip',
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
      const probe = { ...examples.ring, back: false, z: 0 };

      const drawing = {
        ...settings,
        mode: 'Boardview',
        fit: 0,
        leads: { ...lifted, red: probe },
      } as const;

      const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });

      scene
        .expectMount(measureBoardArea())
        .mounted(drawBoard, { ...probe, inspect: false, lift: null })
        .expectMount(drawBoard({ ...settings, fit: 0, leads: { ...lifted, red: probe } }))
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .expectMount(drawBoard(drawing))
        .click(toggle)
        .expectMount(drawBoard({ ...drawing, linked: false }))
        .click(HtmlLocator.role('button', { name: 'Back' }))
        .expectMount(drawBoard({ ...drawing, linked: false, back: true }))
        .click(toggle)
        .expectMount(drawBoard(drawing))
        .click(HtmlLocator.role('button', { name: 'Back' }))
        .expectMount(drawBoard({ ...drawing, back: true, leads: lifted }));
    }),
);

it.effect('keeps a probe when entering 3D and lifts it on F', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const probe = { ...examples.ring, back: false, z: 0 };
    const orbit = { ...settings, mode: '3D', fit: 0, leads: { ...lifted, red: probe } } as const;

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { ...lifted, red: probe } }))
      .click(HtmlLocator.role('button', { name: '3D' }))
      .expectMount(drawBoard(orbit))
      .mounted(drawBoard, 'flip')
      .expectMount(drawBoard({ ...orbit, back: true, leads: lifted }));
  }),
);

it.effect('selects either face from the toolbar and keeps the Lighting panel', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const initial = { ...settings, fit: 0, leads: lifted };

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard(initial))
      .click(HtmlLocator.role('button', { name: 'Back' }))
      .expectMount(drawBoard({ ...initial, back: true }))
      .click(HtmlLocator.role('button', { name: 'Front' }))
      .expectMount(drawBoard(initial))
      .expect(HtmlLocator.role('button', { name: 'Direct' }))
      .toBeAbsent()
      .expect(HtmlLocator.role('button', { name: 'Diffused' }))
      .toBeAbsent()
      .expect(HtmlLocator.role('heading', { name: 'Lighting' }))
      .toHaveText('Lighting');
  }),
);

const late = { ...examples.ring, back: false, z: 0 };

it.effect.each([
  { action: 'placing', inspect: false, lift: null },
  { action: 'inspecting', inspect: true, lift: null },
  { action: 'lifting', inspect: false, lift: 'red' as const },
])('ignores $action on the front once the back is shown', ({ inspect, lift }) =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const rear = { ...settings, fit: 0, back: true };
    const probe = { ...examples.ring, back: true, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, leads: lifted }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Inspect a part or a pad/u)
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, leads: { ...lifted, red: probe } }))
      .mounted(drawBoard, { ...probe, inspect: false, lift: 'red' })
      .expectMount(drawBoard({ ...rear, leads: lifted }));
  }),
);

it.effect('follows the drawing face in an unlinked Boardview and the board face elsewhere', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });
    const inspector = HtmlLocator.role('complementary');
    const probe = late;

    const drawing = {
      ...settings,
      mode: 'Boardview',
      fit: 0,
      leads: { ...lifted, red: probe },
    } as const;

    const unlinked = { ...drawing, linked: false, back: true };
    const pad = { ...examples.ring, inspect: true, lift: null };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .click(toggle)
      .mounted(drawBoard, 'flip')
      .expectMount(drawBoard(unlinked))
      .mounted(drawBoard, { ...pad, back: false })
      .expect(inspector)
      .toHaveText(/Inspect a part or a pad/u)
      .mounted(drawBoard, { ...pad, back: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(inspector)
      .toHaveText(/Inspector.*Back · /u)
      .click(HtmlLocator.role('button', { name: 'Microscope' }))
      .mounted(drawBoard, { ...late, back: true, inspect: false, lift: null })
      .expect(inspector)
      .toHaveText(/Front · /u)
      .mounted(drawBoard, { ...probe, inspect: false, lift: 'red' })
      .expect(inspector)
      .toHaveText(/Lifted/u)
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .click(toggle)
      .mounted(drawBoard, { ...pad, back: false })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .mounted(drawBoard, { ...pad, back: true })
      .expect(inspector)
      .toHaveText(/Inspector.*Front · /u)
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...pad, back: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(inspector)
      .toHaveText(/Inspector.*Back · /u);
  }),
);

it.effect.each([
  { board: 'Back', drawing: 'Front', back: true },
  { board: 'Front', drawing: 'Back', back: false },
])(
  'keeps late contacts off both faces with the board on $board and the drawing on $drawing',
  ({ back }) =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
      const inspector = HtmlLocator.role('complementary');
      const view = { ...settings, fit: 0, linked: false };
      const contact = { ...examples.ring, z: 0, inspect: false, lift: null };
      const start = scene.expectMount(measureBoardArea());
      const inspected = back ? /Inspector.*Front · /u : /Inspector.*Back · /u;

      // Bring both sides to the opposite face before the drawing is unlinked.
      const ready = back ? start : start.mounted(drawBoard, 'flip');

      ready
        .expectMount(drawBoard({ ...settings, fit: 0, back: !back, leads: lifted }))
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .click(HtmlLocator.role('checkbox', { name: 'Sync 2D views' }))
        .click(HtmlLocator.role('button', { name: 'Microscope' }))
        .expectMount(drawBoard({ ...view, back: !back, leads: lifted }))
        .mounted(drawBoard, 'flip')
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .mounted(drawBoard, { ...contact, back: !back })
        .expectMount(drawBoard({ ...view, mode: 'Boardview', back: !back, leads: lifted }))
        .mounted(drawBoard, { ...contact, back })
        .expectMount(drawBoard({ ...view, mode: 'Boardview', back: !back, leads: lifted }))
        .expect(inspector)
        .toHaveText(/Inspect a part or a pad/u)
        .mounted(drawBoard, { ...contact, back: !back, inspect: true })
        .resolve(HtmlCommand.ScrollIntoView, { found: true })
        .expect(inspector)
        .toHaveText(inspected)
        .expect(inspector)
        .toHaveText(/Lifted/u);
    }),
);

it.effect('keeps a probe through late contacts while only the drawing is flipped', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const contact = { ...late, inspect: false, lift: null };

    const drawing = {
      ...settings,
      mode: 'Boardview',
      linked: false,
      fit: 0,
      leads: { ...lifted, red: late },
    } as const;

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, contact)
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .click(HtmlLocator.role('checkbox', { name: 'Sync 2D views' }))
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...contact, back: true })
      .mounted(drawBoard, { ...contact, back: true, lift: 'red' })
      .mounted(drawBoard, { ...contact, lift: 'red' })
      .expectMount(drawBoard({ ...drawing, back: true }))
      .click(HtmlLocator.role('button', { name: 'Microscope' }))
      .expectMount(drawBoard({ ...drawing, mode: 'Microscope', back: false }))
      .mounted(drawBoard, { ...contact, lift: 'red' })
      .expectMount(drawBoard({ ...drawing, mode: 'Microscope', back: false, leads: lifted }));
  }),
);

it.effect('names an unpopulated part when its through pad is inspected from the other face', () =>
  Effect.gen(function* () {
    const pad = board.parts.flatMap((p) => p.pads).find((p) => p.id === examples.ring.padId);

    if (!pad) {
      throw new Error('Missing fixture');
    }

    const socket = {
      x: pad.x,
      y: pad.y,
      reference: 'J9',
      footprintId: 'socket',
      value: 'Socket',
      package: 'Test',
      models: [],
      mounted: false,
      pads: [{ ...pad, number: '2', net: 'TX' }],
      angle: 0,
    };

    const layout = {
      role: 'unknown',
      dnp: false,
      dnpEvidence: 'value' as const,
      excludedFromBom: false,
      courtyard: [],
      fabrication: [],
    };

    const scene = yield* HtmlScene.make(bench, {
      board: { ...board, parts: [socket], back: { ...board.back, parts: [{ ...socket, layout }] } },
      choices: [],
      isRepair: false,
    });

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: null, back: false })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectMount(drawBoard({ ...settings, fit: 0, net: 'TX', leads: lifted }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/J9 · Socket · Not populated, estimated from its value · Pad 2 \/ TX/u);
  }),
);

it.effect('places and lifts each lead by itself', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [], isRepair: false });
    const red = { ...examples.ring, back: false, z: 0 };
    const black = { ...examples.lead, back: false, z: 0.18 };
    const red2 = { ...red, x: red.x + 0.1 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...red, inspect: false, lift: null })
      .click(blackChoice)
      .expect(blackChoice)
      .toHaveAttribute('aria-pressed', 'true')
      .expect(redChoice)
      .toHaveAttribute('aria-pressed', 'false')
      .mounted(drawBoard, { ...black, inspect: false, lift: null })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { red, black } }))
      .mounted(drawBoard, { ...red, inspect: false, lift: 'red' })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { red: null, black } }))
      .expect(blackChoice)
      .toHaveAttribute('aria-pressed', 'true')
      .click(redChoice)
      .mounted(drawBoard, { ...red2, inspect: false, lift: null })
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { red: red2, black } }))
      .mounted(drawBoard, 'flip')
      .expectMount(drawBoard({ ...settings, back: true, fit: 0, leads: lifted }));
  }),
);

const fresh: PlayerBench = {
  caseId: 'gm702b/case',
  board: 'gm702b',
  title: 'No light',
  complaint: 'Nothing lights up.',
  sequence: 0,
  isPowered: false,
  meterMode: 'volts',
  leads: { red: null, black: null },
  removedParts: [],
  fittedParts: [],
  reading: null,
  finish: null,
};

const settled = (confirmed: Partial<PlayerBench>, rest: Partial<BenchState> = {}): BenchState => ({
  confirmed: { ...fresh, ...confirmed },
  pending: [],
  isConnected: true,
  isClosed: false,
  problem: null,
  ...rest,
});

const repairProps = { board, choices: [], isRepair: true };
const ring = { ...examples.ring, back: false, z: 0 };
const lead = { ...examples.lead, back: false, z: 0 };
const leads = { red: ring.padId, black: lead.padId };
const ticket = HtmlLocator.role('dialog', { name: 'Job ticket' });
const power = HtmlLocator.role('switch', { name: 'Power supply' });
const meter = HtmlLocator.role('status', { name: 'Meter' });
const alert = HtmlLocator.role('alert');

const sends = (action: Action) => SendAction.make({ action });

const openBench = Effect.fnUntraced(function* (state: BenchState) {
  const scene = yield* HtmlScene.make(bench, repairProps);

  return scene
    .expectMount(measureBoardArea())
    .loaded('repair', state)
    .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }));
});

it.effect('a new repair opens on the job ticket with both leads in the air', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({}));

    scene
      .expect(ticket)
      .toHaveText(/Nothing lights up/u)
      .click(HtmlLocator.role('button', { name: 'Start the repair' }))
      .expect(ticket)
      .toBeAbsent()
      .expect(meter)
      .toHaveText(/No reading/u)
      .expect(power)
      .toHaveAttribute('aria-checked', 'false')
      .click(HtmlLocator.role('button', { name: 'Job ticket' }))
      .expect(ticket)
      .toHaveText(/No light/u);
  }),
);

it.effect('a resumed repair opens on the bench and lifts the leads it had placed', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 4, isPowered: true, leads }));

    scene
      .expectExact(
        sends({ _tag: 'placeLead', lead: 'red', pad: null }),
        sends({ _tag: 'placeLead', lead: 'black', pad: null }),
      )
      .resolve(SendAction, Component.noop)
      .resolve(SendAction, Component.noop)
      .expect(ticket)
      .toBeAbsent()
      .expect(power)
      .toHaveAttribute('aria-checked', 'true')
      .expect(meter)
      .toHaveText(/No reading/u);
  }),
);

it.effect('a measurement sends the pads under the leads and shows the reading', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({}));

    const powered = settled({
      sequence: 3,
      isPowered: true,
      leads,
      reading: { _tag: 'volts', volts: 2.8337 },
    });

    const powerOn = { id: 'a', action: { _tag: 'switchPower', on: true } } as const;

    scene
      .click(HtmlLocator.role('button', { name: 'Start the repair' }))
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .expectExact(sends({ _tag: 'placeLead', lead: 'red', pad: leads.red }))
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 1, leads: { ...leads, black: null } }))
      .click(HtmlLocator.role('button', { name: 'Black' }))
      .mounted(drawBoard, { ...lead, inspect: false, lift: null })
      .expectExact(sends({ _tag: 'placeLead', lead: 'black', pad: leads.black }))
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 2, leads, reading: { _tag: 'volts', volts: 0 } }))
      .expect(meter)
      .toHaveText(/0\.000 volts DC/u)
      .click(power)
      .expectExact(sends(powerOn.action))
      .resolve(SendAction, Component.noop)
      .loaded('repair', { ...settled({ sequence: 2, leads }), pending: [powerOn] })
      .expect(power)
      .toHaveAttribute('aria-checked', 'true')
      .expect(meter)
      .toHaveText(/Measuring/u)
      .loaded('repair', powered)
      .expect(meter)
      .toHaveText(/2\.834 volts DC/u)
      .loaded('repair', { ...powered, isConnected: false })
      .expect(meter)
      .toHaveText(/Measuring/u)
      .expect(alert)
      .toHaveText(/No contact with the bench/u);
  }),
);

it.effect('turning the board over lifts only the leads that touch a pad', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({}));

    scene
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 1, leads: { ...leads, black: null } }))
      .mounted(drawBoard, 'flip')
      .expectExact(sends({ _tag: 'placeLead', lead: 'red', pad: null }))
      .resolve(SendAction, Component.noop);
  }),
);

it.effect('looking at a part moves no lead', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({}));

    scene
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expectNone();
  }),
);

it.effect.each([
  { name: 'closed', state: settled({ sequence: 3 }, { isClosed: true }) },
  { name: 'repaired', state: settled({ sequence: 3, leads, finish: { _tag: 'repaired' } }) },
])('a $name bench keeps its state', ({ state }) =>
  Effect.gen(function* () {
    const opened = yield* openBench(state);
    const back = HtmlLocator.role('button', { name: 'Back to the bench' });
    const scene = state.confirmed.finish === null ? opened : opened.click(back);

    scene
      .expect(power)
      .toBeDisabled()
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .expectNone()
      .expect(HtmlLocator.role('group', { name: 'Active lead' }))
      .toHaveText(/Lifted.*Lifted/u);
  }),
);

it.effect('a refused action says why', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }, { problem: 'powerOn' }));

    scene.expect(alert).toHaveText('Switch off the power first.');
  }),
);

it.effect('the next action moves a lead whose move failed', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));

    scene
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 1 }, { problem: 'unavailable' }))
      .click(power)
      .expectExact(
        sends({ _tag: 'placeLead', lead: 'red', pad: leads.red }),
        sends({ _tag: 'switchPower', on: true }),
      )
      .resolve(SendAction, Component.noop)
      .resolve(SendAction, Component.noop);
  }),
);

const ringPart = board.parts.find(({ pads }) => pads.some(({ id }) => id === ring.padId));
const reference = ringPart?.reference ?? '';

it.effect('removing a part takes a confirmation, lifts its leads and empties its place', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));
    const removed = { sequence: 3, removedParts: [reference] };

    scene
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 2, leads: { ...leads, black: null } }))
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .click(HtmlLocator.role('button', { name: `Remove ${reference}…` }))
      .expectNone()
      .click(HtmlLocator.role('button', { name: 'Cancel' }))
      .click(HtmlLocator.role('button', { name: `Remove ${reference}…` }))
      .click(HtmlLocator.role('button', { name: `Remove ${reference}` }))
      .expectExact(
        sends({ _tag: 'placeLead', lead: 'red', pad: null }),
        sends({ _tag: 'removePart', part: reference }),
      )
      .resolve(SendAction, Component.noop)
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled(removed))
      .expectMount(
        drawBoard({
          ...settings,
          fit: 0,
          net: ringPart?.pads.find(({ id }) => id === ring.padId)?.net ?? '',
          leads: lifted,
          removedParts: [reference],
        }),
      )
      .click(HtmlLocator.role('button', { name: `Fit a new ${reference}…` }))
      .click(HtmlLocator.role('button', { name: `Fit a new ${reference}` }))
      .expectExact(sends({ _tag: 'fitPart', part: reference }))
      .resolve(SendAction, Component.noop);
  }),
);

it.effect('a part stays while the power is on', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1, isPowered: true }));

    scene
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(HtmlLocator.role('button', { name: `Remove ${reference}…` }))
      .toBeDisabled()
      .expect(HtmlLocator.role('group', { name: 'Rework' }))
      .toHaveText(/Switch off the power/u);
  }),
);

it.effect('a finished repair offers no rework', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1, finish: { _tag: 'repaired' } }));

    scene
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .expect(HtmlLocator.role('group', { name: 'Rework' }))
      .toBeAbsent();
  }),
);

it.effect('a lead on the body of a removed part is lifted too', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));

    const body = {
      ...ring,
      padId: null,
      meshRef: reference,
      terminal: false,
    };

    scene
      .mounted(drawBoard, { ...body, inspect: false, lift: null })
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .click(HtmlLocator.role('button', { name: `Remove ${reference}…` }))
      .click(HtmlLocator.role('button', { name: `Remove ${reference}` }))
      .resolve(SendAction, Component.noop)
      .expect(HtmlLocator.role('group', { name: 'Active lead' }))
      .toHaveText(/Lifted.*Lifted/u);
  }),
);

it.effect('a question never turns into the opposite step', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));
    const removed = settled({ sequence: 2, removedParts: [reference] });
    const removal = HtmlLocator.role('button', { name: `Remove ${reference}` });

    scene
      .loaded('repair', removed)
      .mounted(drawBoard, { ...ring, inspect: true, lift: null })
      .resolve(HtmlCommand.ScrollIntoView, { found: true })
      .click(HtmlLocator.role('button', { name: `Fit a new ${reference}…` }))
      .loaded('repair', settled({ sequence: 3 }, { problem: 'notReworkable' }))
      .expect(removal)
      .toBeAbsent();
  }),
);

const finishButton = HtmlLocator.role('button', { name: 'Finish' });
const result = HtmlLocator.role('dialog', { name: 'Result' });

it.effect('finishing without a proof says why each reading falls short', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));
    const finish = { id: 'a', action: { _tag: 'finish' } } as const;

    const shortfalls = [
      'notVolts',
      'powerOff',
      'beforeRework',
      'otherContacts',
      'outsideGoal',
    ] as const;

    const volts = { _tag: 'volts', volts: 2.83 } as const;
    const empty = { _tag: 'ohms', ohms: null } as const;

    const readings = [
      { reading: empty, leads, shortfalls: ['notVolts'] as const },
      { reading: volts, leads, shortfalls },
    ];

    scene
      .click(finishButton)
      .expectExact(sends(finish.action))
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 1 }, { pending: [finish] }))
      .expect(result)
      .toHaveText(/Checking the board/u)
      .loaded('repair', settled({ sequence: 2, finish: { _tag: 'needsEvidence', readings } }))
      .expect(result)
      .toHaveText(
        /2\.830 V.*J3 pad.*set to ohms.*power was off.*after this reading.*complains.*not right.*No reading/u,
      )
      .click(HtmlLocator.role('button', { name: 'Back to the bench' }))
      .expect(result)
      .toBeAbsent();
  }),
);

it.effect('a board that still fails is not called repaired', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));

    scene
      .click(finishButton)
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 2, finish: { _tag: 'boardFails' } }))
      .expect(result)
      .toHaveText(/does not work yet/u);
  }),
);

it.effect('a finished repair opens on its result and offers a new try', () =>
  Effect.gen(function* () {
    const finish = { _tag: 'repaired' } as const;
    const scene = yield* openBench(settled({ sequence: 9, fittedParts: ['L1'], finish }));

    scene
      .expect(result)
      .toHaveText(/The board works.*New parts: L1/u)
      .expect(HtmlLocator.role('link', { name: 'Do this repair again' }))
      .toHaveAttribute('href', '?case=gm702b%2Fcase&again');
  }),
);

it.effect.each([
  { name: 'failed', rest: { problem: 'unavailable' as const }, shown: /could not do that/u },
  { name: 'met a closed bench', rest: { isClosed: true }, shown: /bench closed/u },
])('a check that $name does not repeat an earlier verdict', ({ rest, shown }) =>
  Effect.gen(function* () {
    const finish = { _tag: 'boardFails' } as const;
    const scene = yield* openBench(settled({ sequence: 2, finish }));

    scene
      .click(finishButton)
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 2, finish }, rest))
      .expect(result)
      .toHaveText(shown);
  }),
);

it.effect('a closed bench cannot be checked', () =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 2 }, { isClosed: true }));

    scene.expect(finishButton).toBeDisabled();
  }),
);

it.effect.each([
  { ohms: 0.5, shown: /0\.5 ohmsΩ$/u },
  { ohms: 401, shown: /401 ohmsΩ$/u },
  { ohms: 1000, shown: /1\.000 kilohmskΩ$/u },
  { ohms: 33_000, shown: /33\.00 kilohmskΩ$/u },
  { ohms: 344_200, shown: /344\.2 kilohmskΩ$/u },
  { ohms: 1e6, shown: /1\.000 megaohmsMΩ$/u },
  { ohms: 4_700_000, shown: /4\.70 megaohmsMΩ$/u },
  { ohms: 'open' as const, shown: /no connection.*Ω$/u },
])('the meter shows a resistance of $ohms in a fitting unit', ({ ohms, shown }) =>
  Effect.gen(function* () {
    const scene = yield* openBench(settled({ sequence: 1 }));
    const reading = { _tag: 'ohms', ohms } as const;
    const ohmsChoice = HtmlLocator.role('button', { name: 'Ohms' });

    scene
      .expect(ohmsChoice)
      .toHaveAttribute('aria-pressed', 'false')
      .expect(meter)
      .toHaveText(/V DC$/u)
      .click(ohmsChoice)
      .expectExact(sends({ _tag: 'setMeter', mode: 'ohms' }))
      .resolve(SendAction, Component.noop)
      .mounted(drawBoard, { ...ring, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .loaded(
        'repair',
        settled({ sequence: 3, meterMode: 'ohms', leads: { ...leads, black: null } }),
      )
      .expect(ohmsChoice)
      .toHaveAttribute('aria-pressed', 'true')
      .expect(meter)
      .toHaveText(/No readingΩ$/u)
      .click(HtmlLocator.role('button', { name: 'Black' }))
      .mounted(drawBoard, { ...lead, inspect: false, lift: null })
      .resolve(SendAction, Component.noop)
      .loaded('repair', settled({ sequence: 4, meterMode: 'ohms', leads, reading }))
      .expect(meter)
      .toHaveText(shown);
  }),
);

it.effect('a powered board gives no resistance, and the rack says why while it matters', () =>
  Effect.gen(function* () {
    const powered = { sequence: 1, isPowered: true, meterMode: 'ohms' } as const;
    const scene = yield* openBench(settled(powered));
    const finish = { _tag: 'repaired' } as const;

    scene
      .expect(alert)
      .toHaveText('Resistance needs the power off.')
      .loaded('repair', settled({ ...powered, sequence: 2, finish }))
      .expect(alert)
      .toHaveText('');
  }),
);

it.effect('a page without a repair offers the repairs of the server', () =>
  Effect.gen(function* () {
    const entry = { caseId: 'gm702b/case', title: 'No light', complaint: 'Nothing lights up.' };
    const props = { board, choices: [], repairs: [entry], isRepair: false };
    const scene = yield* HtmlScene.make(bench, props);

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .expect(HtmlLocator.role('link', { name: /^No light/u }))
      .toHaveAttribute('href', '?case=gm702b%2Fcase');
  }),
);
