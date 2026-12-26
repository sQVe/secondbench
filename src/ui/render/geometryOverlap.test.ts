import { expect, it } from '@effect/vitest';

import base from '../../../boards/gm702b/board.json';
import type { Board, Pad, Part } from '../../core/board.ts';
import { probed } from './fixtures/probed.ts';
import { pick } from './geometry.ts';
import type { Point } from './geometry.ts';

const center = { x: 15, y: 15 };
const angles = [0, 90, 33, -147];

const turned = (angle: number, { x, y }: Point) => {
  const turn = (-angle * Math.PI) / 180;

  return {
    x: center.x + x * Math.cos(turn) - y * Math.sin(turn),
    y: center.y + x * Math.sin(turn) + y * Math.cos(turn),
  };
};

const terminal = { number: 'S', net: 'SHIELD' };

const tab = (id: string, x: number, y: number, width: number, height: number): Pad => ({
  ...terminal,
  id,
  x,
  y,
  width,
  height,
  drill: 0,
  outline: [
    [
      { x: x - width / 2, y: y - height / 2 },
      { x: x + width / 2, y: y - height / 2 },
      { x: x + width / 2, y: y + height / 2 },
      { x: x - width / 2, y: y + height / 2 },
    ],
  ],
});

const ring = (id: string, x: number, y: number, size: number, drill: number): Pad => {
  const sides = 48;

  const outline = Array.from({ length: sides }, (_, index) => {
    const angle = (index * 2 * Math.PI) / sides;

    return { x: x + (size / 2) * Math.cos(angle), y: y + (size / 2) * Math.sin(angle) };
  });

  return { ...terminal, id, x, y, width: size, height: size, drill, outline: [outline] };
};

const placed = (angle: number, pads: readonly Pad[]) =>
  pads.map((pad) => ({
    ...pad,
    ...turned(angle, pad),
    outline: pad.outline.map((points) => points.map((p) => turned(angle, p))),
  }));

const footprint = (angle: number, pads: readonly Pad[]): Part => ({
  ...center,
  angle,
  reference: 'J7',
  value: '',
  package: 'Lab:Terminal',
  mounted: false,
  models: [],
  pads: placed(angle, pads),
});

const scene = (parts: readonly Part[], back = parts): Board => ({
  ...base,
  width: 30,
  height: 30,
  outline: [
    [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 30 },
      { x: 0, y: 30 },
    ],
  ],
  meshes: {},
  markings: [],
  copper: [],
  nets: [],
  silk: [],
  openings: [],
  vias: [],
  parts,
  back: { copper: [], nets: [], silk: [], openings: [], vias: [], parts: back },
  mounts: parts.flatMap((part) =>
    part.pads
      .filter((pad) => pad.drill > 0)
      .map((pad) => ({ x: pad.x, y: pad.y, radius: pad.drill / 2 })),
  ),
});

const faces = [false, true];

const everywhere = (
  pads: readonly Pad[],
  points: readonly Point[],
  back: readonly Pad[] = pads,
) => {
  const results = angles.flatMap((angle) => {
    const board = scene([footprint(angle, pads)], [footprint(angle, back)]);
    const places = points.map((p) => turned(angle, p));

    return faces.map((face) => probed(board, face, places));
  });

  return Array.from(new Set(results.map((ids) => ids.join(' '))));
};

const post = ring('post', 0, -1, 2.2, 1.2);
const frontBlade = tab('front-blade', 0, 1, 1.5, 5);
const backBlade = { ...frontBlade, id: 'back-blade' };

it('touches the plated ring on both faces where the edge blade of its terminal covers it', () => {
  const shared = [
    { x: 0, y: -0.2 },
    { x: 0.7, y: -1.2 },
  ];

  const ringOnly = { x: -0.95, y: -1 };
  const bore = { x: 0.2, y: -1 };
  const bladeOnly = { x: 0, y: 2.5 };

  expect(everywhere([post, frontBlade], [...shared, ringOnly], [backBlade, post])).toEqual([
    'post post post',
  ]);

  expect(everywhere([post, frontBlade], [bore], [backBlade, post])).toEqual(['']);

  expect(everywhere([post, frontBlade], [bladeOnly], [backBlade, post])).toEqual([
    'front-blade',
    'back-blade',
  ]);
});

it('keeps the plated ring where a smaller blade covers it on one face only', () => {
  const strap = tab('strap', 0.9, -1, 0.8, 0.6);

  expect(everywhere([strap, post], [{ x: 0.85, y: -1 }], [post])).toEqual(['post']);
});

const screw = ring('screw', 0, 0, 6.4, 3.2);

const vias = [0, 1, 2].map((n) =>
  ring('via' + n, 2.4 * Math.cos(n * 2), 2.4 * Math.sin(n * 2), 0.8, 0.5),
);

it('touches the stitching rings of a plated screw hole instead of leaving gaps in its land', () => {
  const points = [
    { x: 2.4, y: 0.32 },
    { x: 1.95, y: -1.95 },
    { x: 2.4, y: 0 },
    { x: 0, y: 0 },
  ];

  for (const pads of [
    [screw, ...vias],
    [...vias, screw],
  ]) {
    expect(everywhere(pads, points)).toEqual(['via0 screw  ']);
  }
});

it('names the numbered pad over an unnumbered plated land of the same net', () => {
  const slot = { ...ring('plain', 0, 0, 2.4, 0.8), number: '' };
  const named = tab('named', 0.9, 0, 2, 1);
  const shared = { x: 0.8, y: 0 };
  const plainOnly = { x: -0.8, y: 0 };

  expect(everywhere([slot, named], [shared, plainOnly])).toEqual(['named plain']);

  expect(everywhere([slot, named], [shared, plainOnly], [slot])).toEqual([
    'named plain',
    'plain plain',
  ]);
});

it('names the same pad whatever the file order of equal overlapping pads', () => {
  const twins = [tab('twin-a', -0.2, 0, 2, 1), tab('twin-b', 0.2, 0, 2, 1)];

  expect(everywhere(twins, [{ x: 0, y: 0 }], twins.toReversed())).toEqual(['twin-a']);
});

it('joins overlapping pads without a net if they share their number', () => {
  const hole = { ...ring('hole', 0, 0, 6.4, 3.2), net: '' };
  const via = { ...ring('via', 2.4, 0, 0.8, 0.5), net: '' };

  expect(everywhere([hole, via], [{ x: 2.73, y: 0 }], [via, hole])).toEqual(['via']);
});

it('withholds a point where pads of different terminals overlap', () => {
  const shared = { x: 0, y: 0 };
  const first = tab('first', -0.5, 0, 2, 1);
  const second = tab('second', 0.5, 0, 2, 1);

  const unlike: readonly Pad[][] = [
    [first, { ...second, number: 'T' }],
    [first, { ...second, net: 'SIGNAL' }],
    [first, { ...second, number: '', net: 'SIGNAL' }],
    [
      { ...first, net: '' },
      { ...second, number: 'T', net: '' },
    ],
    [
      { ...first, net: '' },
      { ...second, number: '', net: '' },
    ],
    // One bare land joins two numbered pads. Neither number may win.
    [first, { ...second, number: 'T' }, { ...tab('bare', 0, 0, 3, 2), number: '' }],
  ];

  for (const pads of unlike) {
    expect(everywhere(pads, [shared])).toEqual(['']);
    expect(everywhere(pads.toReversed(), [shared])).toEqual(['']);
  }

  const neighbours = [footprint(0, [first]), { ...footprint(0, [second]), reference: 'J8' }];
  expect(faces.map((back) => probed(scene(neighbours), back, [center]))).toEqual([[null], [null]]);
});

it('accepts a lead or foot on any pad of the touched terminal and refuses all others', () => {
  const part = footprint(0, [post, frontBlade]);
  const board = scene([part]);
  const shared = turned(0, { x: 0, y: -0.2 });
  const foot = { ...shared, meshRef: 'J7', terminal: true };

  expect(pick(board, { ...foot, estimatedPadId: 'front-blade' })?.pad?.id).toBe('post');
  expect(pick(board, { ...foot, estimatedPadId: 'post' })?.pad?.id).toBe('post');
  expect(pick(board, { ...foot, estimatedPadId: 'elsewhere' })?.pad).toBeNull();
  expect(pick(board, { ...shared, leadPadId: 'front-blade' })?.pad?.id).toBe('post');
  expect(pick(board, { ...shared, leadPadId: 'elsewhere' })?.pad).toBeNull();

  // A pin in the bore touches no land of its own, even where another land spans the hole.
  const pinned = { ...part, estimatedTerminals: [{ padId: 'post', pin: true, vertices: [] }] };
  const tip = { ...turned(0, { x: 0, y: -1 }), meshRef: 'J7', terminal: true };
  const fitted = scene([pinned]);
  expect(pick(fitted, { ...tip, estimatedPadId: 'post' })?.pad?.id).toBe('post');
  expect(pick(board, turned(0, { x: 0, y: 2.5 }))?.pad?.id).toBe('front-blade');
});
