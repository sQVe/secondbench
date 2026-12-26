import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import board from '../../boards/gm702b/board.json';
import examples from '../../boards/gm702b/examples.json';
import { bench, drawBoard, measureBoardArea } from './bench.ts';

const settings = {
  net: '',
  mode: 'Microscope',
  linked: true,
  back: false,
  lighting: { brightness: 100, reflection: 80, angle: 0 },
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

    const scene = yield* HtmlScene.make(bench, { board: { ...board, parts: [part] }, choices: [] });

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: null, back: false })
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
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Estimated envelope only/u);
  }),
);

describe('Bench', () => {
  it.effect('shows the board area size once it is measured', () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
      .expectMount(drawBoard({ ...settings, fit: 0, leads: { ...lifted, red: probe } }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(new RegExp(sensor.value, 'u'));
  }),
);

it.effect('preserves a raised probe when switching between views', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
      const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const initial = { ...settings, fit: 0, leads: lifted };

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard(initial))
      .click(HtmlLocator.role('button', { name: 'Back' }))
      .expectMount(drawBoard({ ...initial, back: true }))
      .click(HtmlLocator.role('button', { name: 'Front' }))
      .expectMount(drawBoard(initial))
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
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const rear = { ...settings, fit: 0, back: true };
    const probe = { ...examples.ring, back: true, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, leads: lifted }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Select a component or pad/u)
      .mounted(drawBoard, { ...probe, inspect: false, lift: null })
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, leads: { ...lifted, red: probe } }))
      .mounted(drawBoard, { ...probe, inspect: false, lift: 'red' })
      .expectMount(drawBoard({ ...rear, leads: lifted }));
  }),
);

it.effect('follows the drawing face in an unlinked Boardview and the board face elsewhere', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
      .toHaveText(/Select a component or pad/u)
      .mounted(drawBoard, { ...pad, back: true })
      .expect(inspector)
      .toHaveText(/InspectorBack · /u)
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
      .mounted(drawBoard, { ...pad, back: true })
      .expect(inspector)
      .toHaveText(/InspectorFront · /u)
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...pad, back: true })
      .expect(inspector)
      .toHaveText(/InspectorBack · /u);
  }),
);

it.effect.each([
  { board: 'Back', drawing: 'Front', back: true },
  { board: 'Front', drawing: 'Back', back: false },
])(
  'keeps late contacts off both faces with the board on $board and the drawing on $drawing',
  ({ back }) =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [] });
      const inspector = HtmlLocator.role('complementary');
      const view = { ...settings, fit: 0, linked: false };
      const contact = { ...examples.ring, z: 0, inspect: false, lift: null };
      const start = scene.expectMount(measureBoardArea());
      const inspected = back ? /InspectorFront · /u : /InspectorBack · /u;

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
        .toHaveText(/Select a component or pad/u)
        .mounted(drawBoard, { ...contact, back: !back, inspect: true })
        .expect(inspector)
        .toHaveText(inspected)
        .expect(inspector)
        .toHaveText(/Lifted/u);
    }),
);

it.effect('keeps a probe through late contacts while only the drawing is flipped', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
    });

    scene
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, leads: lifted }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: null, back: false })
      .expectMount(drawBoard({ ...settings, fit: 0, net: 'TX', leads: lifted }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/J9 · Socket · Not populated, estimated from its value · Pad 2 \/ TX/u);
  }),
);

it.effect('places and lifts each lead by itself', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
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
