import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import type { Part } from '../../../core/board.ts';
import { bench, fitted, onBoard } from '../fixtures/bench.ts';
import { probed } from '../fixtures/probed.ts';
import { pick } from '../geometry.ts';
import { evidence } from '../inspection.ts';
import { bodyContact, components } from '../parts/assembly.ts';
import { headerPins } from '../parts/headers.ts';
import { deposits } from './deposits.ts';
import { estimatedWires } from './wires.ts';

const holes = [
  { number: '1', x: -5, y: 0, drill: 0.8 },
  { number: '2', x: 5, y: 0, drill: 0.8 },
];

const drawn = { kind: 'through', evidence: 'drilled-fab' };

const axial = (part: Partial<Part> = {}, lands = holes, fit = {}) =>
  fitted({ reference: 'R1', ...part }, lands, { ...drawn, ...fit });

const wired = (part: Part, ...others: Part[]) =>
  estimatedWires(part, [part, ...others]).map((wire) => wire.pad.number);

const both = ['1', '2'];

it('leads a wire from the wall in front of each hole', () => {
  const wires = estimatedWires(axial(), []);

  expect(wires.map(({ toward }) => toward.x)).toEqual([1, -1]);
  expect(wires.map(({ toward }) => Math.abs(toward.y))).toEqual([0, 0]);
  expect(wires[0]?.reach).toBeCloseTo(2.1);
  expect(wires[0]?.width).toBeCloseTo(0.8 * Math.SQRT1_2);

  const [wide] = estimatedWires(axial({}, [{ number: '1', x: -5, y: 0, drill: 1.2 }]), []);

  expect(wide?.width).toBe(0.6);

  const upright = axial({}, [
    { number: '1', x: 0, y: -4, drill: 0.8 },
    { number: '2', x: 0, y: 4, drill: 0.8 },
  ]);

  const [upper, lower] = estimatedWires(upright, []);

  expect([upper?.toward.y, lower?.toward.y]).toEqual([1, -1]);
});

it('reads its own contact on a wire, on the rest of its ring and on its rear', () => {
  const spots = [
    { x: -5, y: 0 },
    { x: -4.4, y: 0 },
    { x: -5.6, y: 0 },
    { x: -5, y: 0.6 },
  ];

  for (const angle of [0, 90, 215]) {
    for (const back of [false, true]) {
      const part = axial({ angle });
      const board = bench([part], back);
      const points = spots.map((spot) => onBoard(part, spot));

      expect(probed(board, back, points)).toEqual(['R1.0', 'R1.0', 'R1.0', 'R1.0']);
      expect(probed(board, !back, points.slice(1))).toEqual(['R1.0', 'R1.0', 'R1.0']);
    }
  }
});

it('reads the ring between the hole and a wall above or below it', () => {
  const part = axial({}, [
    { number: '1', x: 0, y: -4, drill: 0.8 },
    { number: '2', x: 0, y: 4, drill: 0.8 },
  ]);

  const inner = [-3.4, 3.4].map((y) => onBoard(part, { x: 0, y }));
  const outer = [-4.6, 4.6].map((y) => onBoard(part, { x: 0, y }));

  expect(probed(bench([part]), false, inner)).toEqual(['R1.0', 'R1.1']);
  expect(probed(bench([part]), false, outer)).toEqual(['R1.0', 'R1.1']);
});

it('picks a wire as metal of its part that carries the contact in its hole', () => {
  const part = axial();
  const board = bench([part]);
  const meshes = components(board, false);
  const ray = new Raycaster(new Vector3(26, -30, 8), new Vector3(0, 0, -1));
  const hit = ray.intersectObjects(meshes)[0];
  const contact = hit && bodyContact(hit);

  expect(contact).toEqual({ meshRef: 'R1', terminal: false, metalPadId: 'R1.0' });
  expect(pick(board, { x: 26, y: 30, ...contact })).toEqual({ part, pad: part.pads[0] });

  for (const mesh of meshes) {
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
  }
});

it('states that the wires are estimated', () => {
  const part = axial();

  expect(evidence(bench([part]), part, false)).toContain(' · Estimated leads');
  expect(evidence(bench([part]), part, false)).not.toContain('only');
  expect(evidence(bench([part], true), part, true)).toContain(' · Estimated leads');

  const flush = axial({}, [{ number: '1', x: -2, y: 0, drill: 0.8 }]);

  expect(evidence(bench([flush]), flush, false)).not.toContain('Estimated leads');
});

it('draws a wire only for a fitted part with a drawn case', () => {
  expect(wired(axial())).toEqual(both);
  expect(wired(axial({}, holes, { evidence: 'drilled-silk' }))).toEqual(both);
  expect(wired(axial({}, holes, { evidence: 'drilled-pair' }))).toEqual([]);
  expect(wired(axial({}, holes, { evidence: 'case-fab' }))).toEqual([]);
  expect(wired(axial({ models: ['reviewed'] }))).toEqual([]);
  expect(wired(axial({ mounted: false }))).toEqual([]);
  expect(headerPins(axial({ mounted: false }))).toEqual([]);
});

it('draws no wire for a surface package on lands with holes', () => {
  for (const name of [
    'D_MELF-RM10',
    'MiniMELF',
    'D_SMC-RM10',
    'diode_smb',
    'SMAF',
    'DO-214AC',
    'DO213',
    'R_2512_THT',
  ]) {
    expect(wired(axial({ package: 'Lab:' + name }))).toEqual([]);
  }

  for (const name of [
    'SMART_D',
    'D_DO-41',
    'R_Axial_DIN0207_P10.16mm',
    'TO-220',
    'P12512',
    'PLASMA',
  ]) {
    expect(wired(axial({ package: 'Lab:' + name }))).toEqual(both);
  }
});

const lone = (hole: Partial<(typeof holes)[number]>) =>
  wired(axial({}, [{ number: '1', x: -5, y: 0, drill: 0.8, ...hole }]));

it('draws no wire to a hole that is no contact or that no single wall faces', () => {
  expect(lone({})).toEqual(['1']);
  expect(lone({ drill: 0 })).toEqual([]);
  expect(lone({ number: '' })).toEqual([]);
  expect(lone({ number: 'SH1' })).toEqual([]);
  expect(lone({ number: 'MP' })).toEqual([]);
  expect(lone({ number: 'TAB' })).toEqual([]);
  expect(lone({ number: 'S1' })).toEqual([]);

  expect(lone({ x: -3.04 })).toEqual([]);
  expect(lone({ x: -3.06 })).toEqual(['1']);
  expect(lone({ y: 1.6 })).toEqual([]);
  expect(lone({ y: 1.4 })).toEqual([]);
  expect(lone({ y: 1.34 })).toEqual(['1']);
});

it('takes S1 of a switch for a contact and not for a shield', () => {
  const lands = ['S1', 'MP', 'TAB', 'SH'].map((number, index) => ({
    number,
    x: -5,
    y: index - 1,
    width: 0.6,
    height: 0.6,
    drill: 0.4,
  }));

  expect(wired(axial({}, lands))).toEqual([]);
  expect(wired(axial({}, lands, { type: 'switch' }))).toEqual(['S1']);
  expect(wired(axial({}, lands, { kind: 'switch' }))).toEqual(['S1']);
});

it('draws no wire for a part that stands on one of its contacts', () => {
  const upright = [
    { number: '1', x: 0, y: 0, drill: 0.8 },
    { number: '2', x: 5, y: 0, drill: 0.8 },
  ];

  const beside = { offsetX: 0.5 };
  const third = { number: '3', x: -5, y: 0, drill: 0.8 };

  expect(wired(axial({}, upright, beside))).toEqual([]);
  expect(wired(axial({}, [...upright, third]))).toEqual([]);
  expect(wired(axial({}, [{ number: 'MP', x: 0, y: 0, drill: 0.8 }, ...holes]))).toEqual(both);
});

it('bends the second wire of a part that stands on end down into its hole', () => {
  const [part, cooled] = [0.8, 0.3].map((drill) =>
    axial({ angle: 90 }, [
      { number: '1', x: 0, y: 0, drill: 0.8 },
      { number: '2', x: 5, y: 0, drill },
    ]),
  );

  if (!part || !cooled) {
    throw new Error('Missing part');
  }

  expect(wired(part)).toEqual(['2']);
  // This place lies between the case and the pad, so only the wire can be there.
  expect(probed(bench([part]), false, [onBoard(part, { x: 3.8, y: 0 })])).toEqual(['R1.1']);
  expect(wired(cooled)).toEqual([]);
});

it('draws no wire to a wall that is not there', () => {
  const beside = [{ number: '1', x: -5, y: 1.2, drill: 0.8 }];

  expect(wired(axial({}, beside))).toEqual(['1']);
  expect(wired(axial({}, beside, { evidence: 'drilled-fab-round' }))).toEqual([]);

  const openings = [{ x: -3, y: -1.5, width: 1, height: 3 }];

  expect(wired(axial({}, holes, { openings }))).toEqual(['2']);
});

it('draws no wire when a contact has a second place', () => {
  const hole = { number: '1', x: -5, y: 0, drill: 0.8 };
  const far = { ...hole, x: -7, y: 1 };

  expect(wired(axial({}, [hole, { ...hole, x: -7, y: 3 }]))).toEqual([]);
  expect(wired(axial({}, [hole, { ...hole, x: -7, y: 3, number: '2' }]))).toEqual(['1']);
  expect(wired(axial({}, [hole, far]))).toEqual([]);
  expect(wired(axial({}, [hole, { ...far, number: '2', y: 1.3 }]))).toEqual(['1', '2']);

  // A button has two legs for each contact.
  expect(wired(axial({}, [hole, { ...hole, x: 5 }]))).toEqual(['1', '1']);
  expect(wired(axial({}, [hole, { ...hole, x: 6 }]))).toEqual(['1', '1']);

  expect(
    wired(
      axial({}, [
        { ...hole, y: -1 },
        { ...hole, y: 1 },
      ]),
    ),
  ).toEqual(['1', '1']);
});

it('keeps every wire off the other pads of its part', () => {
  const between = { number: '3', x: -3.8, y: 0, width: 0.6, height: 0.6 };
  const lands = (y: number) => [...holes, { ...between, y, drill: 0 }];

  expect(wired(axial({}, lands(0)))).toEqual(['2']);
  expect(headerPins(axial({}, lands(0)))).toHaveLength(1);
  expect(wired(axial({}, lands(0.5)))).toEqual(['2']);
  expect(wired(axial({}, lands(0.7)))).toEqual(both);
});

const other = (lands: Parameters<typeof fitted>[1], fit = {}) =>
  fitted({ reference: 'U2', x: 26.2, y: 30, mounted: false }, lands, fit);

it('keeps every wire off the pads, holes and bodies of other parts', () => {
  const size = { width: 0.6, height: 0.6 };

  expect(wired(axial(), other([{ number: '1', x: 0, y: 0, ...size }]))).toEqual(['2']);
  expect(wired(axial(), other([{ number: '1', x: 0, y: 0, ...size, drill: 0.6 }]))).toEqual(['2']);
  expect(wired(axial(), other([{ number: '1', x: 0, y: 1, ...size }]))).toEqual(both);

  // This land lies between the middle and the edge of the wire, and touches neither.
  const thin = { number: '1', x: 0, y: 0.15, width: 0.6, height: 0.1 };

  expect(wired(axial(), other([thin]))).toEqual(['2']);
  expect(wired(axial(), { ...other([thin]), angle: 30, x: 26, y: 29.7 })).toEqual(['2']);

  const bore = { number: '1', x: 0, y: 0.6, width: 0.1, height: 0.1, drill: 1 };

  expect(wired(axial(), other([bore]))).toEqual(['2']);
  expect(wired(axial(), other([{ ...bore, y: 1, drill: 5 }]))).toEqual(['2']);

  // The boxes of this land and the wire overlap at a corner, but the land is turned away from it.
  const diamond = (y: number) =>
    fitted({ x: 27.35, y, angle: 45, mounted: false }, [{ number: '1', x: 0, y: 0, ...size }], {});

  expect(wired(axial(), diamond(30.53))).toEqual(both);
  expect(wired(axial(), diamond(30.4))).toEqual(['2']);

  for (const angle of [90, 200]) {
    const turned = axial({ angle });
    const spot = onBoard(turned, { x: -3.8, y: 0 });
    const inWay = { ...spot, reference: 'U2', mounted: false };

    expect(wired(turned, fitted(inWay, [{ number: '1', x: 0, y: 0, ...size }], {}))).toEqual(['2']);
  }

  const body = { ...other([]), mounted: true };
  const small = { width: 0.6, height: 0.6, offsetX: 0, offset: 0 };
  const fit = { kind: 'neutral', evidence: 'case-fab', ...small };

  expect(wired(axial(), { ...body, fit })).toEqual(['2']);
  expect(wired(axial(), { ...body, fit: { ...fit, offset: 1 } })).toEqual(both);
  expect(wired(axial(), { ...body, fit: { ...fit, rise: 11 } })).toEqual(both);
  expect(wired(axial(), { ...body, fit: { ...fit, rise: 1.3 } })).toEqual(['2']);
});

const posts = (...parts: Part[]) =>
  deposits(bench(parts), []).filter((deposit) => deposit.post !== undefined).length;

it('keeps every wire off copper that a neighbour leaves bare in the mask', () => {
  const plain = other([{ number: '1', x: 0, y: 0, width: 0.6, height: 0.6 }]);
  const copperOnly = plain.pads.map((pad) => ({ ...pad, exposed: pad.outline }));

  expect(wired(axial(), { ...plain, pads: [], copperOnly })).toEqual(['2']);
  expect(wired(axial(), { ...plain, pads: [], copperOnly: plain.pads })).toEqual(both);
});

it('settles every part of a crowded face on its own, in any order', () => {
  const row = [42, 6, 30, 54, 18].map((x) => axial({ reference: 'R' + x, x }));
  const pad = { number: '1', width: 0.6, height: 0.6 };

  const lands = other([
    { ...pad, x: 0, y: 0 },
    { ...pad, x: 19.8, y: 0 },
  ]);

  const wiresOn = (...others: Part[]) => {
    const face = [...others, ...row];

    return row.map((part) => estimatedWires(part, face).map((wire) => wire.pad.number));
  };

  expect(wiresOn(lands)).toEqual([['1'], both, ['2'], both, both]);

  // This land starts far to the left of the last wires that it meets.
  const long = other([{ ...pad, x: 12, y: 0, width: 60 }]);

  expect(wiresOn(long)).toEqual([[], ['1'], [], [], []]);
});

it('works out the wires of a face once', () => {
  const part = axial();
  const face = [part];

  expect(estimatedWires(part, face)).toBe(estimatedWires(part, face));
});

it('bends a wire at half the height of the case and names the wall it leaves', () => {
  const pins = headerPins(axial());

  expect(pins.map((pin) => pin.rise)).toEqual([1, 1]);
  expect(pins.map((pin) => pin.row)).toEqual([1, 0]);

  const [flat] = headerPins(axial({}, holes, { depth: 0.6 }));

  expect(flat?.rise).toBe(flat?.width);
});

it('states no leads and shapes no solder around a wire that it leaves out', () => {
  const part = axial({}, holes.slice(0, 1));
  const crossed = other([{ number: '1', x: 0, y: 0, width: 0.6, height: 0.6 }]);

  expect(posts(part)).toBe(1);
  expect(posts(part, crossed)).toBe(0);
  expect(evidence(bench([part]), part, false)).toContain('Estimated leads');
  expect(evidence(bench([part, crossed]), part, false)).not.toContain('Estimated leads');
});

it('drops the metal of a wire that would cross a neighbour', () => {
  const lands = [{ number: '1', x: 0, y: 0, width: 0.6, height: 0.6 }];
  const crossed = other(lands);
  const spot = [{ x: 26.2, y: 30 }];

  expect(probed(bench([axial(), crossed]), false, spot)).toEqual(['U2.0']);
  expect(probed(bench([axial()]), false, spot)).toEqual(['R1.0']);
});
