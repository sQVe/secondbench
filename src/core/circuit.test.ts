import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { circuitNodes, circuitResistors, parseCircuit } from './circuit.ts';

const buckStage = {
  title: 'buck_stage',
  elements: [
    {
      _tag: 'buckOutput',
      name: 'buck',
      output: 'switch_node',
      setpointVolts: 3.3,
      currentLimitAmps: 3,
      regulationSiemens: 100,
    },
    {
      _tag: 'inductor',
      name: 'output_inductor',
      positive: 'switch_node',
      negative: 'rail',
      henries: 2.2e-6,
    },
    { _tag: 'resistor', name: 'load', positive: 'rail', negative: 'ground', ohms: 3.3 },
  ],
};

const withElement = (element: Record<string, unknown>) => ({
  ...buckStage,
  elements: [...buckStage.elements, element],
});

const resistor = (fields: Record<string, unknown>) => ({
  _tag: 'resistor',
  name: 'extra',
  positive: 'rail',
  negative: 'ground',
  ohms: 10,
  ...fields,
});

describe('parseCircuit', () => {
  it.effect('accepts a buck stage', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit(buckStage);

      expect(circuit.elements.map((element) => element.name)).toEqual([
        'buck',
        'output_inductor',
        'load',
      ]);
    }),
  );

  it.effect.each([
    ['a newline and a control block', 'load\n.control'],
    ['a space', 'load 2'],
    ['an uppercase letter', 'Load'],
    ['a leading digit', '1load'],
    ['a double underscore', 'load__sense'],
    ['a trailing underscore', 'load_'],
    ['an empty name', ''],
  ])('rejects an element name with %s', ([, name]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(withElement(resistor({ name }))));

      expect(error.message).toContain('Expected a string matching the RegExp');
      expect(error.message).toContain('["name"]');
    }),
  );

  it.effect('rejects a node name that carries deck text', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        parseCircuit(withElement(resistor({ positive: 'rail\n.endc' }))),
      );

      expect(error.message).toContain('Expected a string matching the RegExp');
      expect(error.message).toContain('["positive"]');
    }),
  );

  it.effect.each([
    [0, 'Expected a value greater than 0'],
    [-1, 'Expected a value greater than 0'],
    [Number.NaN, 'Expected a finite number'],
    [Number.POSITIVE_INFINITY, 'Expected a finite number'],
  ] as const)('rejects a resistance of %s ohms', ([ohms, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(withElement(resistor({ ohms }))));

      expect(error.message).toContain(reason);
      expect(error.message).toContain('["ohms"]');
    }),
  );

  it.effect('rejects two elements with one name', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(withElement(resistor({ name: 'load' }))));

      expect(error.message).toContain('Element names must be unique.');
    }),
  );

  it.effect('rejects a circuit whose only node is ground', () =>
    Effect.gen(function* () {
      const shorted = {
        title: 'shorted',
        elements: [
          {
            _tag: 'resistor',
            name: 'first',
            positive: 'ground',
            negative: 'ground',
            ohms: 1,
          },
        ],
      };

      const error = yield* Effect.flip(parseCircuit(shorted));

      expect(error.message).toContain('A circuit needs a node other than ground.');
    }),
  );

  it.effect('accepts element and node names with digits', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit(withElement(resistor({ name: 'r1', positive: 'net3' })));

      expect(circuitResistors(circuit)).toContain('r1');
      expect(circuitNodes(circuit)).toContain('net3');
    }),
  );

  it.effect.each(['voltageSource', 'inductor'])(
    'rejects a %s whose two terminals share a node',
    (tag) =>
      Effect.gen(function* () {
        const shorted = { _tag: tag, name: 'shorted', positive: 'rail', negative: 'rail' };
        const value = tag === 'inductor' ? { henries: 1e-6 } : { volts: 1 };
        const error = yield* Effect.flip(parseCircuit(withElement({ ...shorted, ...value })));

        expect(error.message).toContain('A voltage source or inductor needs two different nodes.');
      }),
  );

  it.effect('accepts a circuit whose only ground reference is a buck output', () =>
    Effect.gen(function* () {
      const groundFree = buckStage.elements.filter((element) => element._tag !== 'resistor');
      const circuit = yield* parseCircuit({ ...buckStage, elements: groundFree });

      expect(circuit.elements.map((element) => element.name)).toEqual(['buck', 'output_inductor']);
      expect(circuitNodes(circuit)).not.toContain('ground');
    }),
  );

  it.effect('rejects a circuit with no ground reference', () =>
    Effect.gen(function* () {
      const floating = {
        title: 'floating',
        elements: [{ _tag: 'resistor', name: 'load', positive: 'a', negative: 'b', ohms: 1 }],
      };

      const error = yield* Effect.flip(parseCircuit(floating));

      expect(error.message).toContain('A circuit needs a ground reference.');
    }),
  );
});

describe('circuitNodes and circuitResistors', () => {
  it.effect(
    'list the buck output node but not its internal setpoint node, and only resistors',
    () =>
      Effect.gen(function* () {
        const circuit = yield* parseCircuit(buckStage);

        expect([...circuitNodes(circuit)]).toEqual(['switch_node', 'rail', 'ground']);
        expect([...circuitResistors(circuit)]).toEqual(['load']);
      }),
  );
});
