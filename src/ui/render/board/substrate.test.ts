import { expect, it } from '@effect/vitest';
import { Raycaster, Mesh, Vector3, MeshBasicMaterial, ShapeUtils } from 'three';
import { vi } from 'vitest';

import board from '../../../../boards/gm702b/board.json';
import examples from '../../../../boards/gm702b/examples.json';
import { pick } from '../geometry.ts';
import { laminate, sided, substrate } from './substrate.ts';

it('eases the outer rim within the imported bounds and keeps the drill open', () => {
  const geometry = laminate(board);
  geometry.computeBoundingBox();
  const mesh = new Mesh(geometry);

  const height = (x: number, y: number) =>
    new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.point.z;

  expect(geometry.boundingBox?.max.x).toBeCloseTo(board.width);
  expect(height(examples.bore.x, examples.bore.y)).toBeUndefined();
  expect(height(examples.ring.x, examples.ring.y)).toBeCloseTo(0);
  expect(height(0.01, 0.01)).toBeUndefined();
  expect(height(0.01, board.height / 2)).toBeLessThan(0);
});

it.each([
  { x: 16.464466, y: 3.535534 },
  { x: 15.544967, y: 2.269952 },
])('keeps acute outlines facing outwards at $x, $y', (vertex) => {
  const outline = [[{ x: 0, y: 0 }, { x: 20, y: 0 }, vertex, { x: 0, y: 10 }]];

  const geometry = laminate({ ...board, width: 20, height: 10, outline, parts: [], mounts: [] });
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');

  for (const group of geometry.groups.filter((candidate) => candidate.materialIndex === 0)) {
    for (let i = group.start; i < group.start + group.count; i++) {
      const outward = positions.getZ(i) === 0 ? 1 : -1;
      expect(normals.getZ(i) * outward).toBeGreaterThan(0);
    }
  }
});

it.each([true, false])(
  'assigns opposite cap normals to separate artwork for technical=%s',
  (technical) => {
    const geometry = sided(board, technical);
    const normals = geometry.getAttribute('normal');
    const positions = geometry.getAttribute('position');
    const faces = geometry.groups.filter((group) => group.materialIndex !== 1);
    expect(faces.map((group) => group.materialIndex)).toEqual([2, 0]);

    for (const face of faces) {
      const back = face.materialIndex === 2;
      const elevation = back ? -board.thickness : 0;
      const sign = back ? -1 : 1;

      for (let i = face.start; i < face.start + face.count; i += 3) {
        expect(positions.getZ(i)).toBeCloseTo(elevation);
        expect(normals.getZ(i)).toBeCloseTo(sign);
      }
    }
  },
);

it('cuts the full slot through both faces and excludes the opening from probe picks', () => {
  const part = board.parts.find((candidate) => candidate.pads.some((pad) => pad.drill > 0));
  const pad = part?.pads.find((candidate) => candidate.drill > 0);

  if (!part || !pad) {
    throw new Error('Missing plated contact');
  }

  const slot = [
    { x: pad.x - 0.4, y: pad.y - 0.2 },
    { x: pad.x + 0.4, y: pad.y - 0.2 },
    { x: pad.x + 0.4, y: pad.y + 0.2 },
    { x: pad.x - 0.4, y: pad.y + 0.2 },
  ];

  const slotted = {
    ...board,
    mounts: [{ x: pad.x, y: pad.y, radius: 0.2, slot }],
    parts: [{ ...part, mounted: false, pads: [{ ...pad, drill: 0.4, slot }] }],
  };

  const mesh = new Mesh(laminate(slotted));
  const tip = { x: pad.x + 0.3, y: pad.y };
  const rim = { x: pad.x, y: pad.y + 0.3 };

  const ray = (x: number, y: number) =>
    new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1)).intersectObject(mesh);

  expect(ray(tip.x, tip.y)).toHaveLength(0);
  expect(ray(rim.x, rim.y).length).toBeGreaterThan(0);
  expect(pick(slotted, tip)?.pad).toBeNull();
  expect(pick(slotted, rim)?.pad?.id).toBe(pad.id);
});

it('keeps coincident drill centers and their original radii without cutting the laminate twice', () => {
  const boundary = [
    { x: 0, y: 0 },
    { x: 22, y: 0 },
    { x: 22, y: 22 },
    { x: 0, y: 22 },
  ];

  const count = 400;

  const mounts = Array.from({ length: count }, (_, i) => ({
    x: (i % 20) + 1,
    y: Math.floor(i / 20) + 1,
    radius: 0.35,
  }));

  const holes = mounts.map((c) =>
    Array.from({ length: 32 }, (_, i) => ({
      x: c.x + c.radius * Math.cos((i * Math.PI) / 16),
      y: c.y + c.radius * Math.sin((i * Math.PI) / 16),
    })),
  );

  const pin = board.parts.flatMap((p) => p.pads).find((p) => !p.drill);

  if (!pin) {
    throw new Error('Missing fixture land');
  }

  const pad = { ...pin, x: 1, y: 1, outline: [boundary] };
  const owner = board.parts.find((p) => p.pads.includes(pin));

  if (!owner) {
    throw new Error('Missing footprint');
  }

  const parts = [{ ...owner, pads: [pad], mounted: false, models: [] }];

  const dense = {
    ...board,
    width: 22,
    height: 22,
    outline: [boundary],
    mounts: [...mounts, { x: 1, y: 1, radius: 0.35 }],
    parts,
    milling: [{ boundary, holes }],
  };

  for (const technical of [true, false]) {
    const geometry = laminate(dense, technical);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());

    const height = (x: number, y: number) =>
      new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.point.z;

    expect(height(1, 1)).toBeUndefined();
    expect(height(20, 20)).toBeUndefined();
    expect(height(1, 1.4)).toBeCloseTo(0);

    const rim = height(0.01, 10);
    expect(rim).toBeDefined();
    expect((rim ?? 0) < 0).toBe(!technical);

    expect(geometry.getAttribute('position').count / 3).toBeLessThan(58_000);
    geometry.dispose();
    mesh.material.dispose();
  }

  expect(pick(dense, { x: 1, y: 1 }, true)).toBeNull();
  expect(pick(dense, { x: 1.36, y: 1 }, true)?.pad?.id).toBe(pad.id);
});

it('preserves narrow webs between a drill and the routed edge in either view', () => {
  const shape = {
    ...board,
    width: 10,
    height: 8,
    outline: [
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 8 },
        { x: 0, y: 8 },
      ],
    ],
    mounts: [{ x: 0.31, y: 4, radius: 0.29 }],
    parts: [],
  };

  for (const technical of [true, false]) {
    const geometry = laminate(shape, technical);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());

    const height = (x: number) =>
      new Raycaster(new Vector3(x, -4, 1), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.point.z;

    expect(height(0.31)).toBeUndefined();
    expect(height(0.04)).toBeUndefined();
    expect(height(0.59)).toBeUndefined();
    expect(height(0.01)).toBeDefined();
    expect(height(0.62)).toBeCloseTo(0);
    geometry.dispose();
    mesh.material.dispose();
  }
});

it('triangulates isolated drills locally while retaining tightly spaced bores and the gap between them', () => {
  const boundary = [
    { x: 0, y: 0 },
    { x: 30, y: 0 },
    { x: 30, y: 30 },
    { x: 0, y: 30 },
  ];

  const mounts = Array.from({ length: 625 }, (_, i) => ({
    x: (i % 25) + 2,
    y: Math.floor(i / 25) + 2,
    radius: 0.35,
  }));

  mounts.push({ x: 1.299, y: 2, radius: 0.35 });

  const holes = mounts.map((c) =>
    Array.from({ length: 32 }, (_, i) => ({
      x: c.x + c.radius * Math.cos((i * Math.PI) / 16),
      y: c.y + c.radius * Math.sin((i * Math.PI) / 16),
    })),
  );

  const scene = {
    ...board,
    width: 30,
    height: 30,
    outline: [boundary],
    milling: [{ boundary, holes }],
    mounts,
    parts: [],
  };

  const triangulate = vi.spyOn(ShapeUtils, 'triangulateShape');

  try {
    const geometry = laminate(scene, true);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());

    const height = (x: number) =>
      new Raycaster(new Vector3(x, -2, 1), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.point.z;

    expect(height(1.299)).toBeUndefined();
    expect(height(1.6495)).toBeCloseTo(0);
    expect(height(2)).toBeUndefined();
    expect(height(3.34)).toBeUndefined();
    expect(height(3.36)).toBeCloseTo(0);

    const sizes = triangulate.mock.calls.map(
      ([outer, inner]) => outer.length + inner.flat().length,
    );

    expect(Math.max(...sizes)).toBeLessThan(4000);
    geometry.dispose();
    mesh.material.dispose();
  } finally {
    triangulate.mockRestore();
  }
});

const artwork = (size: number) => {
  const map = () => ({ data: new Uint8Array(4), width: size, height: 1 });

  return { finish: map(), relief: map() };
};

const images = (mesh: ReturnType<typeof substrate>['mesh']) =>
  [mesh.material[0], mesh.material[2]].map((material) => {
    const image: unknown = material?.map?.image;

    return image;
  });

it('shows supplied artwork on its own side without painting on the page', () => {
  const { mesh, coat, show, dispose } = substrate(board, 4096);
  const sides = [artwork(8), artwork(8)];

  coat(sides);
  show(false, '', false);

  expect(images(mesh)).toEqual(sides.map(({ finish }) => finish));
  dispose();
});

it('paints a side itself when its artwork is too large for the GPU', () => {
  const pages: string[] = [];

  vi.stubGlobal('document', {
    createElement: (name: string) => {
      pages.push(name);

      return { getContext: () => null };
    },
  });

  const { coat, show, dispose } = substrate(board, 4);

  coat([artwork(8), artwork(8)]);

  expect(() => {
    show(false, '', false);
  }).toThrow('Missing canvas context');

  expect(pages).toEqual(['canvas']);
  dispose();
  vi.unstubAllGlobals();
});
