import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { parseElements } from '../src/core/circuit.ts';
import { measureOhms } from '../src/core/ohmmeter.ts';
import { ap3012kOhms } from './ap3012k.ts';
import { buildSimulation } from './simulation.ts';

const resistor = (name: string, positive: string, negative: string, ohms: number) => ({
  _tag: 'resistor',
  name,
  positive,
  negative,
  ohms,
});

const diode = (anode: string, cathode: string, saturationAmps: number) => ({
  _tag: 'diode',
  name: 'junction',
  anode,
  cathode,
  saturationAmps,
  emission: 1,
  seriesOhms: 1,
});

const siliconAmps = 1e-14;
const schottkyAmps = 1e-6;
const ledAmps = 2.3e-19;

/** Measure from the node `red` to the black lead on `ground`. */
const ohmsAcross = Effect.fnUntraced(function* (input: readonly unknown[]) {
  const { solve } = yield* buildSimulation();
  const elements = yield* parseElements(input);

  return yield* measureOhms({ elements, nodeOf: (net) => net }, 'red', solve);
}, Effect.provide(NodeServices.layer));

describe('measureOhms', () => {
  it.effect.each([
    [1e-9, 0],
    [0.04, 0],
    [0.5, 0.5],
    [399.9, 399.9],
    [401.4, 401],
    [4700, 4700],
    [33_004, 33_000],
    [100e3, 100e3],
    [3.9e6, 3.9e6],
    [39.9e6, 39.9e6],
    [41e6, 'open'],
    [1e12, 'open'],
  ] as const)('reads %d ohm as %s', ([ohms, shown]) =>
    Effect.gen(function* () {
      expect(yield* ohmsAcross([resistor('part', 'red', 'ground', ohms)])).toBe(shown);
    }),
  );

  it.effect('reads open without any path between the leads', () =>
    Effect.gen(function* () {
      const apart = [resistor('one', 'red', 'far', 100), resistor('two', 'other', 'ground', 100)];

      expect(yield* ohmsAcross([])).toBe('open');
      expect(yield* ohmsAcross(apart)).toBe('open');
    }),
  );

  it.effect('reads parts in parallel and ignores what hangs on one lead or a capacitor', () =>
    Effect.gen(function* () {
      const reading = yield* ohmsAcross([
        resistor('first', 'red', 'ground', 1000),
        resistor('second', 'red', 'ground', 3000),
        resistor('dangling', 'red', 'nowhere', 10),
        { _tag: 'capacitor', name: 'bulk', positive: 'red', negative: 'ground', farads: 1e-3 },
        { _tag: 'capacitor', name: 'link', positive: 'red', negative: 'isle', farads: 1e-6 },
      ]);

      expect(reading).toBe(750);
    }),
  );

  it.effect.each([
    [100, 100],
    [100e3, 100e3],
  ] as const)('does not open a silicon junction across %d ohm', ([ohms, shown]) =>
    Effect.gen(function* () {
      const reading = yield* ohmsAcross([
        resistor('part', 'red', 'ground', ohms),
        diode('red', 'ground', siliconAmps),
      ]);

      expect(reading).toBe(shown);
    }),
  );

  it.effect('reads a junction as megohms forward and open backward', () =>
    Effect.gen(function* () {
      const forward = yield* ohmsAcross([diode('red', 'ground', siliconAmps)]);

      expect(forward).toBeGreaterThan(1e6);
      expect(forward).toBeLessThan(40e6);
      expect(yield* ohmsAcross([diode('ground', 'red', siliconAmps)])).toBe('open');
    }),
  );

  it.effect('has too little voltage to light an LED', () =>
    Effect.gen(function* () {
      const led = { ...diode('red', 'ground', ledAmps), emission: 2 };

      expect(yield* ohmsAcross([led])).toBe('open');
    }),
  );

  it.effect('opens a Schottky junction and lets it lower the reading in one direction', () =>
    Effect.gen(function* () {
      const part = resistor('part', 'red', 'ground', 10e3);
      const forward = yield* ohmsAcross([part, diode('red', 'ground', schottkyAmps)]);
      const backward = yield* ohmsAcross([part, diode('ground', 'red', schottkyAmps)]);

      expect(forward).toBeLessThan(5e3);
      expect(backward).toBeGreaterThan(Number(forward));
    }),
  );
});

describe('the AP3012K without power and with an open coil', () => {
  const [input, switchSide, ground] = ['3.3V', 'Net-(D2-A)', 'GND'];

  it.effect.each([
    { name: 'input to switch side', red: input, black: switchSide, from: 330e3, to: 360e3 },
    { name: 'switch side to input', red: switchSide, black: input, from: 2e6, to: 6e6 },
    { name: 'input to ground', red: input, black: ground, from: 1e6, to: 40e6 },
  ])('reads the paths around the coil from $name', ({ red, black, from, to }) =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();
      const ohms = yield* ap3012kOhms(simulation, ['L1'], { red, black });

      expect(ohms).toBeGreaterThan(from);
      expect(ohms).toBeLessThan(to);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
