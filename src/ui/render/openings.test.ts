import { afterEach, expect, it, vi } from '@effect/vitest';

import data from '../../../boards/gm702b/board.json';
import type { Board } from '../../core/board.ts';
import { probed } from './fixtures/probed.ts';
import { pick } from './geometry.ts';
import { openCase } from './openings.ts';
import { components } from './parts/assembly.ts';

type Fit = NonNullable<Board['parts'][number]['fit']>;

const land = (id: string, x: number, y: number) => ({
  id,
  x,
  y,
  drill: 0,
  number: id,
  net: id,
  width: 1,
  height: 1,
  outline: [
    [
      { x: x - 0.5, y: y - 0.5 },
      { x: x + 0.5, y: y - 0.5 },
      { x: x + 0.5, y: y + 0.5 },
      { x: x - 0.5, y: y + 0.5 },
    ],
  ],
});

// The part is turned, so its own right is up on the board.
const connector = (fit: Partial<Fit>): Board['parts'][number] => ({
  angle: 90,
  value: '',
  models: [],
  mounted: true,
  x: 30,
  y: 30,
  reference: 'J1',
  package: 'Lab:Zed',
  pads: [land('covered', 30, 33), land('open', 30, 27)],
  layout: { role: 'unknown', dnp: false, excludedFromBom: false, courtyard: [], fabrication: [] },
  fit: {
    kind: 'neutral',
    type: 'socket',
    evidence: 'case-fab',
    width: 12,
    height: 10,
    offsetX: 0,
    offset: 0,
    ...fit,
  },
});

const neighbour = (x: number, y: number): Board['parts'][number] => {
  const { fit: _fit, ...part } = connector({});

  return { ...part, x, y, reference: 'TP1', mounted: false, pads: [land('beside', x, y)] };
};

const scene = (...parts: Board['parts']): Board => {
  const plain = { vias: [], copper: [], nets: [], silk: [], openings: [] };

  return {
    ...data,
    ...plain,
    width: 60,
    height: 60,
    outline: [
      [
        { x: 0, y: 0 },
        { x: 60, y: 0 },
        { x: 60, y: 60 },
        { x: 0, y: 60 },
      ],
    ],
    mounts: [],
    markings: [],
    meshes: {},
    parts,
    back: { ...data.back, ...plain, parts: [] },
  };
};

const openings = [{ x: 2.35, y: -0.65, width: 1.3, height: 1.3 }];

const spots = [
  { x: 30, y: 33 },
  { x: 30, y: 27 },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

it('hides every contact under a case without openings', () => {
  expect(probed(scene(connector({})), false, spots)).toEqual([null, null]);
});

it('lets a probe reach only the contact at an opening', () => {
  for (const evidence of ['case-fab', 'case-fab-round']) {
    const board = scene(connector({ evidence, width: 12, height: 12, openings }));
    expect(probed(board, false, spots)).toEqual([null, 'open']);
    expect(pick(board, { x: 30, y: 27 }, true)?.pad?.id).toBe('open');
    expect(pick(board, { x: 30, y: 26.5 }, true)?.pad?.id).toBe('open');
  }
});

it('leaves the corners around a round case free', () => {
  const corner = { x: 25, y: 25 };
  const round = { width: 12, height: 12, openings };

  const probe = (evidence: string) =>
    probed(scene(connector({ ...round, evidence }), neighbour(25, 25)), false, [corner]);

  expect(probe('case-fab-round')).toEqual(['beside']);
  expect(probe('case-fab')).toEqual([null]);
});

it('builds no geometry without openings or without a case around them', () => {
  const body = { width: 4, height: 4, offset: 0 };
  expect(openCase(body, 1)).toBeNull();
  expect(openCase({ ...body, openings: [{ x: -3, y: -3, width: 6, height: 6 }] }, 1)).toBeNull();

  const shape = openCase({ ...body, openings: [{ x: -3, y: -3, width: 4, height: 6 }] }, 1);

  shape?.computeBoundingBox();
  expect(shape?.boundingBox?.min.toArray()).toEqual([1, -2, -0.5]);
  expect(shape?.boundingBox?.max.toArray()).toEqual([2, 2, 0.5]);
});

it('prints the surface of a case with openings', () => {
  const brush: object = new Proxy(() => brush, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 1 : brush),
    set: () => true,
  });

  vi.stubGlobal('document', { createElement: () => ({ getContext: () => brush }) });

  for (const fit of [{}, { openings }]) {
    const [mesh] = components(scene(connector(fit)), false);
    expect(mesh?.material.map).not.toBeNull();
  }
});
