import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import type { Board, Part } from './board.ts';
import { boardCircuit, parsePartModel, parseValue, parseWiring } from './library.ts';
import type { BoardState } from './library.ts';

const partOf = (reference: string, value: string, nets: readonly string[]): Part => ({
  x: 0,
  y: 0,
  reference,
  value,
  package: '',
  angle: 0,
  mounted: true,
  models: [],
  pads: nets.map((net, index) => ({
    x: 0,
    y: 0,
    id: `${reference}-${index + 1}`,
    number: `${index + 1}`,
    net,
    width: 1,
    height: 1,
    drill: 0,
    outline: [],
  })),
});

const front = [
  partOf('R1', '10k', ['3.3V', 'Net-(D1-A)']),
  partOf('D1', 'Red', ['GND', 'Net-(D1-A)']),
  partOf('L1', '10uH', ['3.3V', 'OUT\n.control']),
  partOf('J1', 'CONN', ['GND', '3.3V', 'EXTRA']),
  partOf('FID1', '', ['']),
];

const back = [
  partOf('C1', '1.0uF', ['OUT\n.control', 'GND']),
  partOf('JP1', 'Jumper', ['EXTRA', '3.3V']),
];

const face = { copper: [], silk: [], vias: [], openings: [] };

const board: Board = {
  title: 'Test board',
  licence: 'MIT',
  notice: 'None',
  credit: 'None',
  width: 1,
  height: 1,
  thickness: 1,
  outline: [],
  meshes: {},
  mounts: [],
  markings: [],
  ...face,
  parts: front,
  back: { ...face, parts: back },
};

const wiringInput = {
  ground: 'GND',
  supply: '3.3V',
  jumpers: { JP1: [['1', '2']] },
  parts: {
    R1: { model: 'resistor' },
    C1: { model: 'capacitor' },
    D1: { model: 'led' },
    L1: { model: 'coil' },
  },
  unmodelled: { J1: 'Nothing is plugged in.' },
};

const estimated = (value: number) => ({ value, provenance: 'estimated', basis: 'A guess.' });

const led = {
  kind: 'diode',
  part: 'LED',
  pins: { cathode: '1', anode: '2' },
  values: {
    saturationAmps: estimated(1e-19),
    emission: estimated(2),
    seriesOhms: estimated(5),
  },
};

const coil = {
  kind: 'inductor',
  part: 'Coil',
  pins: { positive: '1', negative: '2' },
  values: { windingOhms: estimated(0.5) },
};

const boost = {
  kind: 'boostRegulator',
  part: 'Boost',
  pins: { supply: '1', switchNode: '2', feedback: '3', enable: '4', ground: '5' },
  values: {
    referenceVolts: estimated(1.25),
    currentLimitAmps: estimated(0.75),
    regulationSiemens: estimated(10),
    switchOhms: estimated(1),
    undervoltageLockoutVolts: estimated(2),
    overvoltageVolts: estimated(29),
    enableThresholdVolts: estimated(1),
    enableOffsetVolts: estimated(0.65),
    enableOhms: estimated(40e3),
    feedbackOhms: estimated(28e6),
    switchLeakageOhms: estimated(500e6),
    efficiency: estimated(0.8),
    quiescentOhms: estimated(1200),
  },
};

const powered: BoardState = { supplyVolts: 3.3, openParts: new Set() };

const build = Effect.fnUntraced(function* (
  input: unknown = wiringInput,
  state: BoardState = powered,
  layout: Board = board,
) {
  const wiring = yield* parseWiring(input);

  const models = new Map([
    ['led', yield* parsePartModel(led)],
    ['coil', yield* parsePartModel(coil)],
    ['boost', yield* parsePartModel(boost)],
  ]);

  return yield* boardCircuit(layout, wiring, models, state);
});

const withParts = (parts: Record<string, unknown>) => ({
  ...wiringInput,
  parts: { ...wiringInput.parts, ...parts },
});

it.each([
  ['4.7k', '', 4700],
  ['100', '', 100],
  ['1.0uF', 'F', 1e-6],
  ['100nF', 'F', 1e-7],
  ['10uH', 'H', 1e-5],
  ['10uH', 'F', undefined],
  ['4k7', '', undefined],
  ['10k 1%', '', undefined],
  ['10k\n.control', '', undefined],
  ['', '', undefined],
] as const)('parseValue reads %j with the unit %j as %s', (written, unit, value) => {
  expect(parseValue(written, unit)).toBe(value);
});

describe('parsePartModel', () => {
  it.effect('rejects a datasheet value without a link', () =>
    Effect.gen(function* () {
      const values = { windingOhms: { ...estimated(1), provenance: 'datasheet' } };
      const error = yield* Effect.flip(parsePartModel({ ...coil, values }));

      expect(error.message).toContain('A value without a source is an estimate.');
    }),
  );
});

describe('boardCircuit', () => {
  it.effect('builds each part from the nets and values of both sides of the layout', () =>
    Effect.gen(function* () {
      const { circuit, nodeOf } = yield* build();
      const supply = nodeOf('3.3V');
      const output = nodeOf('OUT\n.control');
      const lamp = nodeOf('Net-(D1-A)');

      expect(circuit.elements).toEqual([
        {
          _tag: 'voltageSource',
          name: 'bench_supply',
          positive: supply,
          negative: 'ground',
          volts: 3.3,
        },
        { _tag: 'resistor', name: 'r1', positive: supply, negative: lamp, ohms: 1e4 },
        { _tag: 'capacitor', name: 'c1', positive: output, negative: 'ground', farads: 1e-6 },
        {
          _tag: 'diode',
          name: 'd1',
          anode: lamp,
          cathode: 'ground',
          saturationAmps: 1e-19,
          emission: 2,
          seriesOhms: 5,
        },
        {
          _tag: 'inductor',
          name: 'l1',
          positive: supply,
          negative: 'l1_winding',
          henries: 1e-5,
        },
        {
          _tag: 'resistor',
          name: 'l1_winding',
          positive: 'l1_winding',
          negative: output,
          ohms: 0.5,
        },
      ]);
    }),
  );

  it.effect('refuses a board where nothing has a path to ground', () =>
    Effect.gen(function* () {
      const state = { supplyVolts: undefined, openParts: new Set(['D1']) };
      const error = yield* Effect.flip(build(wiringInput, state));

      expect(error).toHaveProperty('reason', 'No part of the board has a path to ground.');
    }),
  );

  it.effect('gives nets that a jumper joins one node and never uses their names', () =>
    Effect.gen(function* () {
      const { nodeOf } = yield* build();

      expect(nodeOf('EXTRA')).toBe(nodeOf('3.3V'));
      expect(nodeOf('GND')).toBe('ground');
      expect(nodeOf('OUT\n.control')).toMatch(/^net_\d+$/);
      expect(nodeOf('nowhere')).toBeUndefined();
    }),
  );

  it.effect('leaves out an open part and an absent supply', () =>
    Effect.gen(function* () {
      const state = { supplyVolts: undefined, openParts: new Set(['L1']) };
      const { circuit } = yield* build(wiringInput, state);

      expect(circuit.elements.map((element) => element.name)).toEqual(['r1', 'd1']);
    }),
  );

  it.effect('leaves out a part that no direct current can reach', () =>
    Effect.gen(function* () {
      const whole = yield* build();
      const { circuit } = yield* build(wiringInput, { ...powered, openParts: new Set(['L1']) });

      expect(whole.circuit.elements.map((element) => element.name)).toContain('c1');
      expect(circuit.elements.map((element) => element.name)).not.toContain('c1');
    }),
  );

  it.effect.each([
    ['leaves out a placed part', { ...wiringInput, unmodelled: {} }, 'leaves out J1'],
    ['names a part that is not placed', withParts({ R9: { model: 'resistor' } }), 'has no R9'],
    ['names a part twice', withParts({ J1: { model: 'led' } }), 'names twice J1'],
    ['names an unknown model', withParts({ D1: { model: 'zener' } }), 'unknown model zener'],
    ['reads a value that is none', withParts({ D1: { model: 'resistor' } }), 'no readable value'],
    ['names an unknown ground', { ...wiringInput, ground: 'VSS' }, 'no net VSS'],
    ['names an unknown supply', { ...wiringInput, supply: '12V' }, 'no net 12V'],
    ['joins a missing pad', { ...wiringInput, jumpers: { JP1: [['1', '3']] } }, 'no pads 1 and 3'],
  ] as const)('refuses wiring that %s', ([, input, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(build(input));

      expect(error).toMatchObject({ _tag: 'BoardCircuitInvalid' });
      expect(error).toHaveProperty('reason', expect.stringContaining(reason));
    }),
  );

  it.effect.each([
    ['a value of zero', partOf('R1', '0', ['3.3V', 'Net-(D1-A)']), 'R1 has no readable value'],
    [
      'one pad number on two nets',
      {
        ...partOf('R1', '10k', []),
        pads: ['3.3V', 'GND'].flatMap((net) => partOf('R1', '10k', [net]).pads),
      },
      'two nets on R1',
    ],
  ] as const)('refuses a part with %s', ([, part, reason]) =>
    Effect.gen(function* () {
      const layout = { ...board, parts: [part, ...front.slice(1)] };
      const error = yield* Effect.flip(build(wiringInput, powered, layout));

      expect(error).toHaveProperty('reason', expect.stringContaining(reason));
    }),
  );

  it.effect('refuses to open a part without a model', () =>
    Effect.gen(function* () {
      const state = { ...powered, openParts: new Set(['J1']) };
      const error = yield* Effect.flip(build(wiringInput, state));

      expect(error).toHaveProperty('reason', 'No model can open J1.');
    }),
  );

  const chip = partOf('U1', 'Boost', ['3.3V', 'OUT\n.control', 'FB', 'EN', 'GND']);
  const rectifier = partOf('D2', 'Diode', ['5V', 'OUT\n.control']);
  const boostBoard = { ...board, parts: [...front, chip, rectifier] };
  const boostParts = { U1: { model: 'boost', rectifier: 'D2' }, D2: { model: 'led' } };

  it.effect('feeds a boost regulator into the cathode of its rectifier', () =>
    Effect.gen(function* () {
      const { circuit, nodeOf } = yield* build(withParts(boostParts), powered, boostBoard);

      expect(circuit.elements.find((element) => element.name === 'u1')).toMatchObject({
        _tag: 'boostRegulator',
        name: 'u1',
        switchNode: nodeOf('OUT\n.control'),
        output: nodeOf('5V'),
      });
    }),
  );

  it.effect('keeps a boost regulator away from its output while its rectifier is open', () =>
    Effect.gen(function* () {
      const state = { ...powered, openParts: new Set(['D2']) };
      const { circuit } = yield* build(withParts(boostParts), state, boostBoard);

      expect(circuit.elements.find((element) => element.name === 'u1')).toMatchObject({
        output: 'u1_unloaded',
      });
    }),
  );

  it.effect.each([
    ['no rectifier', { ...boostParts, U1: { model: 'boost' } }, 'needs a diode'],
    ['a coil as rectifier', { ...boostParts, D2: { model: 'coil' } }, 'needs a diode'],
  ] as const)('refuses a boost regulator with %s', ([, parts, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(build(withParts(parts), powered, boostBoard));

      expect(error).toHaveProperty('reason', expect.stringContaining(reason));
    }),
  );
});
