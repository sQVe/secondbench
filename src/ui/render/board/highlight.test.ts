import { expect, it } from '@effect/vitest';
import { Color, Mesh, Raycaster, Texture, Vector3 } from 'three';

import board from '../../../../boards/gm702b/board.json';
import type { Pad } from '../../../core/board.ts';
import { diagramInk } from './finish.ts';
import { highlights } from './highlight.ts';

const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
];

const pad = (id: string, net: string, outline: Pad['outline']): Pad => ({
  id,
  net,
  outline,
  number: id,
  x: 2,
  y: 2,
  width: 2,
  height: 2,
  drill: 0,
});

const signal = 'A/B\nµ';

const face = {
  ...board,
  copper: [],
  nets: [],
  parts: [
    {
      x: 0,
      y: 0,
      angle: 0,
      reference: 'J1',
      value: '',
      package: '',
      mounted: false,
      models: [],
      pads: [
        pad('1', '__proto__', [square(1, 1, 4), square(2, 2, 2), square(8, 1, 2)]),
        pad('2', signal, [square(4, 1, 3)]),
        pad('3', '', [square(4, 1, 1)]),
        pad('4', '__proto__', [square(11, 1, 1)]),
      ],
    },
  ],
};

const ray = (x: number, y: number) => new Raycaster(new Vector3(x, -y, 2), new Vector3(0, 0, -1));

it('includes copper-only pads behind exposed pads in Boardview', () => {
  const land = pad('via', 'buried', [square(1, 1, 1)]);
  const parts = face.parts.map((part) => ({ ...part, copperOnly: [land] }));
  const { mesh, show, dispose } = highlights({ ...face, parts }, false, new Texture());
  show('buried');
  expect(mesh.visible).toBe(true);
  const hits = ray(1.25, 1.5).intersectObject(new Mesh(mesh.geometry, mesh.material));
  const codes = mesh.geometry.getAttribute('netCode');
  expect(hits.map((hit) => hit.face && codes.getX(hit.face.a))).toEqual([1, 2]);
  dispose();
});

it.each([false, true])(
  'preserves holes, islands and pad paint order on the selected face (back=%s)',
  (back) => {
    const { mesh, show, dispose } = highlights(face, back, new Texture());
    const triangles = new Mesh(mesh.geometry, mesh.material);

    const elevation = back ? -face.thickness : 0;
    const codes = mesh.geometry.getAttribute('netCode');

    const at = (x: number, y: number) =>
      ray(x, y)
        .intersectObject(triangles)
        .map((hit) => {
          expect(hit.point.z).toBeCloseTo(elevation);
          expect(hit.uv?.x).toBeCloseTo(x / face.width);
          expect(hit.uv?.y).toBeCloseTo(1 - y / face.height);

          return hit.face && codes.getX(hit.face.a);
        });

    show('__proto__');
    expect(mesh.visible).toBe(true);
    expect(at(1.25, 2.5)).toEqual([1]);
    expect(at(2.5, 2.5)).toEqual([]);
    expect(at(8.25, 2.5)).toEqual([1]);
    expect(at(4.25, 3.5)).toEqual([1, 2]);
    expect(at(4.25, 1.5)).toEqual([1, 2, 0]);
    expect(at(11.25, 1.5)).toEqual([1]);
    const hits = ray(1.25, 2.5).intersectObject(mesh);
    expect(hits).toEqual([]);
    dispose();
  },
);

it('reuses the diagram and releases only the overlay resources', () => {
  const map = new Texture();
  const { mesh, show, dispose } = highlights(face, false, map);
  const { geometry, material } = mesh;
  const released: string[] = [];
  const version = map.version;
  geometry.addEventListener('dispose', () => released.push('geometry'));
  material.addEventListener('dispose', () => released.push('material'));
  map.addEventListener('dispose', () => released.push('map'));
  expect(mesh.visible).toBe(false);

  for (const net of [signal, 'constructor', '__proto__', '', signal]) {
    show(net);
    expect(mesh.visible).toBe(net === signal || net === '__proto__');
    expect(mesh.geometry).toBe(geometry);
    expect(mesh.material).toBe(material);
    expect(material.map).toBe(map);
    expect(map.version).toBe(version);
  }

  expect(released).toEqual([]);
  dispose();
  expect(released).toEqual(['geometry', 'material']);
});

it('reserves excess red over blue for the pad ink used by the highlight shader', () => {
  for (const [layer, ink] of Object.entries(diagramInk)) {
    const color = new Color(ink);
    expect(color.r > color.b).toBe(layer === 'pad');
  }
});

it.each([false, true])(
  'draws the selected copper even on a face without pads (back=%s)',
  (back) => {
    const net = 'route';
    const nets = [{ net, copper: ['M1,1 5,1 5,5 1,5ZM2,2 2,4 4,4 4,2Z'] }];
    const overlay = highlights({ ...face, parts: [], nets }, back, new Texture());
    const triangles = new Mesh(overlay.mesh.geometry, overlay.mesh.material);

    overlay.show(net);
    expect(overlay.mesh.visible).toBe(true);
    const copper = ray(1.25, 2.5).intersectObject(triangles);
    const hole = ray(2.5, 2.5).intersectObject(triangles);

    expect(copper).toHaveLength(1);
    expect(hole).toHaveLength(0);
    overlay.show('');
    expect(overlay.mesh.visible).toBe(false);
    overlay.dispose();
  },
);

it('dims this face while the selected connection is on the other side', () => {
  const opposite = [{ net: 'other side', copper: ['M1,1 5,1 5,5Z'] }];
  const overlay = highlights(face, false, new Texture(), opposite);

  overlay.show('other side');
  expect(overlay.mesh.visible).toBe(true);
  overlay.show('');
  expect(overlay.mesh.visible).toBe(false);
  overlay.dispose();
});

it('dims unassigned copper beneath named connections', () => {
  const copper = ['M1,1 7,1 7,5 1,5Z'];
  const nets = [{ net: signal, copper: ['M3,1 7,1 7,5 3,5Z'] }];
  const overlay = highlights({ ...face, parts: [], copper, nets }, false, new Texture());
  const { geometry, material } = overlay.mesh;
  const triangles = new Mesh(geometry, material);
  const codes = geometry.getAttribute('netCode');

  const at = (x: number) =>
    ray(x, 2.5)
      .intersectObject(triangles)
      .map((hit) => hit.face && codes.getX(hit.face.a));

  overlay.show(signal);
  expect(at(1.25)).toEqual([0]);
  expect(at(4.25)).toEqual([0, 1]);
  overlay.dispose();
});
