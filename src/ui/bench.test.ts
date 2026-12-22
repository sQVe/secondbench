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
      .expectMount(drawBoard({ ...settings, fit: 0, probe: null }))
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: false, back: false })
      .expectMount(drawBoard({ ...settings, mode: 'Boardview', fit: 0, net: 'RX', probe: null }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/TP5 · SHIELD · Pad 3 \/ RX · No assigned mask opening/u);
  }),
);

it.effect('explains private assembly estimates and counts each footprint once across faces', () =>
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

    const { fit, ...bare } = component;

    const body = {
      ...component,
      reference: 'U3',
      footprintId: 'radio',
      value: 'RF',
      fit: { ...fit, kind: 'neutral', evidence: 'module-rows' },
    };

    const exposed = {
      ...bare,
      reference: 'J1',
      footprintId: 'connector',
      pads: board.parts.flatMap((p) => p.pads).slice(0, 1),
    };

    const layout = {
      role: 'unknown',
      dnp: false,
      excludedFromBom: false,
      courtyard: [],
      fabrication: [],
    };

    const testpoint = {
      ...exposed,
      reference: 'TP2',
      footprintId: 'tp',
      layout: { ...layout, role: 'test-point' },
    };

    const dnp = {
      ...exposed,
      reference: 'D3',
      footprintId: 'unused',
      mounted: false,
      layout: { ...layout, dnp: true },
    };

    const scene = yield* HtmlScene.make(bench, {
      board: {
        ...board,
        markings: [],
        parts: [{ ...bare, mounted: false }, body, exposed, testpoint, dnp],
        back: { ...board.back, parts: [component] },
      },
      choices: [],
      privateView: true,
    });

    const inspector = HtmlLocator.role('complementary');

    scene
      .expect(inspector)
      .toHaveText(/1 estimated body · 1 envelope · 1 footprint shown as pads only · 1 DNP/u)
      .expectMount(measureBoardArea())
      .mounted(drawBoard, {
        back: true,
        x: 8,
        y: 8,
        meshRef: 'diode',
        terminal: false,
        padId: null,
        inspect: true,
        lift: false,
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
        lift: false,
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
    const probe = { ...ring, back: false, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
      .mounted(drawBoard, {
        back: false,
        x: sensor.x,
        y: sensor.y,
        padId: null,
        inspect: true,
        lift: false,
      })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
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
    const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });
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

it.effect(
  'lifts the handheld probe when flipping a linked view but preserves it for a drawing flip',
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(bench, { board, choices: [] });
      const probe = { ...examples.ring, back: false, z: 0 };
      const drawing = { ...settings, mode: 'Boardview', fit: 0, probe } as const;
      const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });

      scene
        .expectMount(measureBoardArea())
        .mounted(drawBoard, { ...probe, inspect: false, lift: false })
        .expectMount(drawBoard({ ...settings, fit: 0, probe }))
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .expectMount(drawBoard(drawing))
        .click(toggle)
        .expectMount(drawBoard({ ...drawing, linked: false }))
        .click(HtmlLocator.role('button', { name: 'Back' }))
        .expectMount(drawBoard({ ...drawing, linked: false, back: true }))
        .click(toggle)
        .expectMount(drawBoard(drawing))
        .click(HtmlLocator.role('button', { name: 'Back' }))
        .expectMount(drawBoard({ ...drawing, back: true, probe: null }));
    }),
);

it.effect('keeps a probe when entering 3D and lifts it on F', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const probe = { ...examples.ring, back: false, z: 0 };
    const orbit = { ...settings, mode: '3D', fit: 0, probe } as const;

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .expectMount(drawBoard({ ...settings, fit: 0, probe }))
      .click(HtmlLocator.role('button', { name: '3D' }))
      .expectMount(drawBoard(orbit))
      .mounted(drawBoard, 'flip')
      .expectMount(drawBoard({ ...orbit, back: true, probe: null }));
  }),
);

it.effect('selects either face from the toolbar and keeps the Lighting panel', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const initial = { ...settings, fit: 0, probe: null };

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
