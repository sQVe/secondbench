import { describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';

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

    const estimatedDnp = {
      ...dnp,
      reference: 'D4',
      footprintId: 'marked',
      layout: { ...layout, dnpEvidence: 'field' as const },
    };

    const scene = yield* HtmlScene.make(bench, {
      board: {
        ...board,
        markings: [],
        parts: [{ ...bare, mounted: false }, body, exposed, testpoint, dnp, estimatedDnp],
        back: { ...board.back, parts: [component] },
      },
      choices: [],
      privateView: true,
    });

    const inspector = HtmlLocator.role('complementary');

    scene
      .expect(inspector)
      .toHaveText(
        /1 estimated body · 1 envelope · 1 footprint shown as pads only · 1 DNP · 1 estimated DNP/u,
      )
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, probe: null }))
      .click(HtmlLocator.role('button', { name: 'Back' }))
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

it.effect('counts the parts that the AI was unsure about', () =>
  Effect.gen(function* () {
    const size = { width: 4, height: 4, offsetX: 0, offset: 0 };
    const fit = { kind: 'chip', evidence: 'fabrication', corrected: true, ...size } as const;
    const [part] = board.parts;

    const parts = [0.6, 0.7, 0.95].map((confidence) =>
      Object.assign({}, part, { mounted: true, fit: { ...fit, confidence } }),
    );

    const legend = Locator.text(
      'The AI was unsure about 2 of the bodies here. Boardview shows them with a dashed outline. The probe may name the wrong contact there.',
    );

    for (const [shown, count] of [
      [parts, 1],
      [parts.slice(2), 0],
    ] as const) {
      const props = { board: { ...board, parts: shown }, choices: [], privateView: true };
      const scene = yield* HtmlScene.make(bench, props);
      const check = scene.expect(legend);

      (count > 0 ? check.toExist() : check.toBeAbsent())
        .expectMount(measureBoardArea())
        .expectMount(drawBoard({ ...settings, fit: 0, probe: null }));
    }
  }),
);

it.effect('says what a private preview left out, and nothing when it is complete', () =>
  Effect.gen(function* () {
    const note = HtmlLocator.role('note');
    const complete = yield* HtmlScene.make(bench, { board, choices: [], privateView: true });

    complete
      .expect(note)
      .toBeAbsent()
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, probe: null }));

    const scene = yield* HtmlScene.make(bench, {
      board: { ...board, omitted: ['files', 'fonts', 'images'] },
      choices: [],
      privateView: true,
    });

    scene
      .expect(note)
      .toHaveText(
        'This preview leaves out the embedded files and images in your layout. Text in custom fonts may look different from KiCad.',
      )
      .expectMount(measureBoardArea())
      .expectMount(drawBoard({ ...settings, fit: 0, probe: null }));
  }),
);

it.effect('says that a private preview estimates its outline, and what it left out', () =>
  Effect.gen(function* () {
    const cases = [
      {
        basis: 'parts',
        omitted: [],
        note: 'Your file has no board edge. This rectangle around the parts is an estimate. The real board can have another size and shape.',
      },
      {
        basis: 'edge',
        omitted: [],
        note: 'Estimated outline. Some cutouts may be missing. Your file is unchanged.',
      },
      {
        basis: 'edge',
        omitted: ['images'],
        note: 'Estimated outline. Some cutouts may be missing. Your file is unchanged. This preview leaves out the images in your layout.',
      },
    ] as const;

    for (const { basis, omitted, note } of cases) {
      const scene = yield* HtmlScene.make(bench, {
        board: { ...board, outlineEstimated: basis, omitted },
        choices: [],
        privateView: true,
      });

      scene
        .expect(HtmlLocator.role('note'))
        .toHaveText(note)
        .expectMount(measureBoardArea())
        .expectMount(drawBoard({ ...settings, fit: 0, probe: null }));
    }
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

const late = { ...examples.ring, back: false, z: 0 };

it.effect.each([
  { action: 'placing', inspect: false, lift: false },
  { action: 'inspecting', inspect: true, lift: false },
  { action: 'lifting', inspect: false, lift: true },
])('ignores $action on the front once the back is shown', ({ inspect, lift }) =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const rear = { ...settings, fit: 0, back: true };
    const probe = { ...examples.ring, back: true, z: 0 };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, probe: null }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/Select a component or pad/u)
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
      .mounted(drawBoard, { ...late, inspect, lift })
      .expectMount(drawBoard({ ...rear, probe }))
      .mounted(drawBoard, { ...probe, inspect: false, lift: true })
      .expectMount(drawBoard({ ...rear, probe: null }));
  }),
);

it.effect('follows the drawing face in an unlinked Boardview and the board face elsewhere', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(bench, { board, choices: [] });
    const toggle = HtmlLocator.role('checkbox', { name: 'Sync 2D views' });
    const inspector = HtmlLocator.role('complementary');
    const probe = late;
    const drawing = { ...settings, mode: 'Boardview', fit: 0, probe } as const;
    const unlinked = { ...drawing, linked: false, back: true };
    const pad = { ...examples.ring, inspect: true, lift: false };

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, { ...probe, inspect: false, lift: false })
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
      .mounted(drawBoard, { ...late, back: true, inspect: false, lift: false })
      .expect(inspector)
      .toHaveText(/Front · /u)
      .mounted(drawBoard, { ...probe, inspect: false, lift: true })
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
      const contact = { ...examples.ring, z: 0, inspect: false, lift: false };
      const start = scene.expectMount(measureBoardArea());
      const inspected = back ? /InspectorFront · /u : /InspectorBack · /u;

      // Bring both sides to the opposite face before the drawing is unlinked.
      const ready = back ? start : start.mounted(drawBoard, 'flip');

      ready
        .expectMount(drawBoard({ ...settings, fit: 0, back: !back, probe: null }))
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .click(HtmlLocator.role('checkbox', { name: 'Sync 2D views' }))
        .click(HtmlLocator.role('button', { name: 'Microscope' }))
        .expectMount(drawBoard({ ...view, back: !back, probe: null }))
        .mounted(drawBoard, 'flip')
        .click(HtmlLocator.role('button', { name: 'Boardview' }))
        .mounted(drawBoard, { ...contact, back: !back })
        .expectMount(drawBoard({ ...view, mode: 'Boardview', back: !back, probe: null }))
        .mounted(drawBoard, { ...contact, back })
        .expectMount(drawBoard({ ...view, mode: 'Boardview', back: !back, probe: null }))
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
    const contact = { ...late, inspect: false, lift: false };
    const drawing = { ...settings, mode: 'Boardview', linked: false, fit: 0, probe: late } as const;

    scene
      .expectMount(measureBoardArea())
      .mounted(drawBoard, contact)
      .click(HtmlLocator.role('button', { name: 'Boardview' }))
      .click(HtmlLocator.role('checkbox', { name: 'Sync 2D views' }))
      .mounted(drawBoard, 'flip')
      .mounted(drawBoard, { ...contact, back: true })
      .mounted(drawBoard, { ...contact, back: true, lift: true })
      .mounted(drawBoard, { ...contact, lift: true })
      .expectMount(drawBoard({ ...drawing, back: true }))
      .click(HtmlLocator.role('button', { name: 'Microscope' }))
      .expectMount(drawBoard({ ...drawing, mode: 'Microscope', back: false }))
      .mounted(drawBoard, { ...contact, lift: true })
      .expectMount(drawBoard({ ...drawing, mode: 'Microscope', back: false, probe: null }));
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
      .expectMount(drawBoard({ ...settings, fit: 0, probe: null }))
      .mounted(drawBoard, { ...examples.ring, inspect: true, lift: false, back: false })
      .expectMount(drawBoard({ ...settings, fit: 0, net: 'TX', probe: null }))
      .expect(HtmlLocator.role('complementary'))
      .toHaveText(/J9 · Socket · Not populated, estimated from its value · Pad 2 \/ TX/u);
  }),
);
