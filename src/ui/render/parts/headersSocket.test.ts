import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';
import { Vector3 } from 'three';

import data from '../../../../boards/gm702b/board.json';
import { boardSchema } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { probed } from '../fixtures/probed.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { evidence } from '../inspection.ts';
import { rotate } from '../placement.ts';
import { deposits } from '../solder/deposits.ts';
import { bodyParts, components } from './assembly.ts';
import { headerPins, pinSections } from './headers.ts';

interface Options {
  readonly angle?: number;
  readonly surface?: boolean;
  readonly lying?: boolean;
}

const pitch = 2.54;
const spacing = 7.62;
const count = 4;
const place = { x: 30, y: 30 };

const box = (x: number, y: number, width: number, height: number) => [
  { x: x - width / 2, y: y - height / 2 },
  { x: x + width / 2, y: y - height / 2 },
  { x: x + width / 2, y: y + height / 2 },
  { x: x - width / 2, y: y + height / 2 },
];

const socket = {
  kind: 'socket',
  evidence: 'vertical-grid',
  width: spacing + pitch,
  height: 10.28,
  offsetX: 0,
  offset: 0,
  axis: 0,
  pitch,
  depth: 4,
  rows: 2,
  spacing,
};

const chip = {
  kind: 'through',
  evidence: 'inline-rows',
  width: 6.35,
  height: count * pitch,
  offsetX: 0,
  offset: 0,
  axis: 0,
  pitch,
  rows: 2,
  spacing,
};

const layout = {
  role: 'unknown',
  dnp: false,
  excludedFromBom: false,
  courtyard: [],
  fabrication: [],
};

const lands = ({ angle = 0, surface = false, lying = false }: Options) => {
  const apart = surface ? spacing + pitch / 2 : spacing;
  const width = surface ? 3.1 : 2.4;

  const board = (across: number, along: number) => {
    const [x, y] = lying ? [along, across] : [across, along];
    const { x: u, y: v } = rotate({ x, y }, (-angle * Math.PI) / 180);

    return { x: place.x + u, y: place.y + v };
  };

  return Array.from({ length: 2 * count }, (_, i) => {
    const side = i < count ? -1 : 1;
    const x = (side * apart) / 2;
    const y = ((i % count) - (count - 1) / 2) * pitch;
    const number = String(i + 1);

    return {
      ...board(x, y),
      id: 'U1.' + number,
      number,
      net: 'N' + number,
      width,
      height: 1.6,
      drill: surface ? 0 : 0.8,
      outline: [box(x, y, width, 1.6).map((p) => board(p.x, p.y))],
    };
  });
};

const placed = (fit: NonNullable<Board['parts'][number]['fit']>, options: Options = {}) => ({
  ...place,
  reference: 'U1',
  package: options.surface === true ? 'Lab:DIP-8_W8.89mm_SMDSocket' : 'Lab:DIP-8_W7.62mm_Socket',
  value: 'TL072',
  angle: options.angle ?? 0,
  mounted: true,
  models: [],
  layout,
  pads: lands(options),
  fit,
});

const plugged = { ...chip, seat: socket };

/** Turn a case so that its rows run along x. */
const lying = <T extends { readonly width: number; readonly height: number }>(fit: T) => ({
  ...fit,
  width: fit.height,
  height: fit.width,
  axis: 1,
});

const scene = (part: ReturnType<typeof placed>): Board => {
  const plain = { vias: [], copper: [], nets: [], silk: [], openings: [] };
  const { fit: _fit, layout: _layout, ...bare } = part;
  const rear = { ...bare, mounted: false };
  const drilled = part.pads.filter((pad) => pad.drill > 0);
  const own = { parts: [part] };
  const other = { parts: drilled.length > 0 ? [rear] : [] };

  return {
    ...data,
    ...plain,
    width: 60,
    height: 60,
    outline: [box(30, 30, 60, 60)],
    mounts: drilled.map(({ x, y, drill }) => ({ x, y, radius: drill / 2 })),
    markings: [],
    meshes: {},
    ...own,
    back: { ...data.back, ...plain, ...other },
  };
};

const steps = 3;

const grid = (part: ReturnType<typeof placed>) =>
  part.pads.flatMap((pad) =>
    Array.from({ length: steps * steps }, (_, i) => {
      const [a, b, , d] = pad.outline[0] ?? [];
      const u = ((i % steps) + 0.5) / steps;
      const v = (Math.floor(i / steps) + 0.5) / steps;
      const [from, right, down] = [a, b, d].map((p) => p ?? pad);

      return {
        x: (from?.x ?? 0) * (1 - u - v) + (right?.x ?? 0) * u + (down?.x ?? 0) * v,
        y: (from?.y ?? 0) * (1 - u - v) + (right?.y ?? 0) * u + (down?.y ?? 0) * v,
      };
    }),
  );

const leans = [undefined, { x: 0.7, y: 0 }, { x: -0.7, y: 0 }, { x: 0, y: 0.7 }, { x: 0, y: -0.7 }];

it('opens no pad of a socket when a chip stands in it', () => {
  for (const angle of [0, 90, 37]) {
    const empty = placed(socket, { angle });
    const full = placed(plugged, { angle });
    const points = grid(empty);

    for (const lean of leans) {
      const opened = [empty, full].flatMap((part) => probed(scene(part), false, points, lean));

      expect(new Set(opened)).toEqual(new Set([null]));

      expect(probed(scene(full), true, points, lean)).toEqual(
        probed(scene(empty), true, points, lean),
      );
    }

    // This is what a hit on the board itself resolves to.
    const picked = points.map((point) => pick(scene(full), point)?.pad);

    expect(new Set(picked)).toEqual(new Set([null]));
    expect(probed(scene(full), true, points)).toContain('U1.1');
  }
});

it('keeps the feet and the solder of a surface socket under a chip', () => {
  const [empty, full] = [socket, plugged].map((fit) => placed(fit, { surface: true }));

  if (!empty || !full) {
    throw new Error('Expected both parts');
  }

  const contacts = probed(scene(empty), false, grid(empty));

  expect(new Set(contacts)).toEqual(new Set([null, ...empty.pads.map((pad) => pad.id)]));
  expect(probed(scene(full), false, grid(full))).toEqual(contacts);
  expect(estimatedJoints(full)).toEqual(estimatedJoints(empty));
  expect(estimatedJoints(full)).toHaveLength(2 * count);
  const bare = [empty, full].map((part) => deposits(scene(part), []).map((d) => d.profile));
  expect(bare[1]).toEqual(bare[0]);
  expect(bare[1]).toContain('edge');
});

it('solders the pins of the socket and not the legs of the chip', () => {
  const [empty, full] = [placed(socket), placed(plugged)];
  const solder = (part: typeof empty) => deposits(scene(part), []).map((d) => d.post);
  expect(solder(full)).toEqual(solder(empty));
  const legs = [...pinSections(full, []).values()];
  expect(solder(full)).not.toEqual(legs);
});

it('stands the chip on its socket with each leg in a mouth and gives them no contact', () => {
  for (const options of [{}, { angle: 90 }, { surface: true }, { angle: 37, lying: true }]) {
    const across = options.lying === true ? 'y' : 'x';
    const flat = { ...lying(chip), seat: lying(socket) };
    const fit = options.lying === true ? flat : plugged;
    const part = placed(fit, options);
    const board = scene(part);
    const pins = headerPins(part);
    expect(pins.map((pin) => pin.row)).toEqual([-1, -1, -1, -1, 1, 1, 1, 1]);
    expect(pins.every((pin) => pin.tinned === true)).toBe(true);

    for (const pin of pins) {
      const foot = new Vector3().applyMatrix4(pin.pose);
      const from = { x: foot.x - place.x, y: -foot.y - place.y };
      const at = rotate(from, ((options.angle ?? 0) * Math.PI) / 180);
      expect(Math.abs(at[across])).toBeCloseTo(spacing / 2);
      const root = new Vector3(pin.reach, 0, 0).applyMatrix4(pin.pose);

      const inward = rotate(
        { x: root.x - place.x, y: -root.y - place.y },
        ((options.angle ?? 0) * Math.PI) / 180,
      );

      expect(Math.abs(inward[across])).toBeLessThan(chip.width / 2);
      expect(foot.z).toBeCloseTo(3.2);
      expect(foot.z + pin.rise).toBeCloseTo(5.835);
      const above = pick(board, { x: foot.x, y: -foot.y, meshRef: 'U1', terminal: false });
      expect(above).toMatchObject({ part: { reference: 'U1' }, pad: null });
    }

    const meshes = components(board, false);

    const top = Math.max(
      ...meshes.map((mesh) => {
        mesh.computeBoundingBox();

        return mesh.boundingBox?.max.z ?? 0;
      }),
    );

    expect(top).toBeCloseTo(7.635);
    const owners = meshes.flatMap((mesh) => bodyParts(mesh) ?? []);
    expect(owners).toHaveLength(2 + 2 * part.pads.length);
    expect(owners.every((owner) => owner === part)).toBe(true);
  }
});

it('selects the part at the rim of its socket', () => {
  for (const angle of [0, 45, 135]) {
    const corner = rotate({ x: 5.05, y: 5.11 }, (-angle * Math.PI) / 180);
    const point = { x: place.x + corner.x, y: place.y + corner.y };
    expect(pick(scene(placed(plugged, { angle })), point, true)?.part?.reference).toBe('U1');
  }
});

it('says that the chip in a socket is an estimate', () => {
  const part = placed(plugged);
  const note = evidence(scene(part), part, false);
  expect(note).toContain('Estimated chip in this socket');
  expect(note).toContain('Estimated body');
  expect(note).not.toContain('board plugged');
  const empty = placed(socket);
  expect(evidence(scene(empty), empty, false)).not.toContain('chip');
});

it('receives the rows of the socket beneath a chip', () => {
  const board = Schema.decodeSync(boardSchema)(scene(placed(plugged)));
  expect(board.parts[0]?.fit?.seat).toEqual(socket);
});
