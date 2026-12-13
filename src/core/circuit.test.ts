import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { circuitNodes, maximumNameLength, parseCircuit } from './circuit.ts';

const buckStage = {
  title: 'buck_stage',
  elements: [
    {
      _tag: 'buckOutput',
      name: 'buck',
      input: 'input',
      ground: 'ground',
      output: 'switch_node',
      setpointVolts: 3.3,
      currentLimitAmps: 3,
      regulationSiemens: 100,
      undervoltageLockoutVolts: 4,
      efficiency: 0.9,
      quiescentOhms: 100e3,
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

const buckWith = (fields: Record<string, unknown>) => ({
  ...buckStage,
  elements: [{ ...buckStage.elements[0], ...fields }, ...buckStage.elements.slice(1)],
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

  it.effect('rejects a name longer than 64 characters and accepts one of 64', () =>
    Effect.gen(function* () {
      const longestName = 'a'.repeat(maximumNameLength);

      const error = yield* Effect.flip(
        parseCircuit(withElement(resistor({ name: `${longestName}b` }))),
      );

      const circuit = yield* parseCircuit(withElement(resistor({ name: longestName })));

      expect(error.message).toContain('["name"]');
      expect(circuit.elements.map((element) => element.name)).toContain(longestName);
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
    [0, 'Expected a value greater than or equal to 1e-12'],
    [-1, 'Expected a value greater than or equal to 1e-12'],
    [Number.NaN, 'Expected a finite number'],
    [Number.POSITIVE_INFINITY, 'Expected a finite number'],
    [9e-13, 'Expected a value greater than or equal to 1e-12'],
  ] as const)('rejects a resistance of %s ohms', ([ohms, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(withElement(resistor({ ohms }))));

      expect(error.message).toContain(reason);
      expect(error.message).toContain('["ohms"]');
    }),
  );

  it.effect('accepts the smallest resistance the solver keeps, 1e-12 ohms', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit(withElement(resistor({ ohms: 1e-12 })));

      expect(circuit.elements.at(-1)).toMatchObject({ _tag: 'resistor', ohms: 1e-12 });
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

      expect(circuit.elements.map((element) => element.name)).toContain('r1');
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

  it.effect.each([
    ['input is its output', { input: 'switch_node' }],
    ['ground is its input', { ground: 'input' }],
    ['ground is its output', { ground: 'switch_node' }],
  ] as const)('rejects a buck output whose %s', ([, fields]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(buckWith(fields)));

      expect(error.message).toContain(
        'A buck output needs separate input, output and ground nodes.',
      );
    }),
  );

  it.effect('rejects a buck quiescent resistance below 1e-12 ohms', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(buckWith({ quiescentOhms: 9e-13 })));

      expect(error.message).toContain('Expected a value greater than or equal to 1e-12');
      expect(error.message).toContain('["quiescentOhms"]');
    }),
  );

  it.effect.each([
    [0, 'Expected a value greater than 0'],
    [1.01, 'Expected a value less than or equal to 1'],
    [Number.NaN, 'Expected a finite number'],
  ] as const)('rejects a buck efficiency of %s', ([efficiency, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(buckWith({ efficiency })));

      expect(error.message).toContain(reason);
      expect(error.message).toContain('["efficiency"]');
    }),
  );

  it.effect('accepts a lossless buck output', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit(buckWith({ efficiency: 1 }));

      expect(circuit.elements[0]).toMatchObject({ _tag: 'buckOutput', efficiency: 1 });
    }),
  );

  const groundReferenceCases = {
    acceptsBuckGroundPin: {
      input: {
        ...buckStage,
        elements: buckStage.elements.filter((item) => item._tag !== 'resistor'),
      },
      expectedElements: ['buck', 'output_inductor'],
    },
    rejectsBuckGroundPinOnSeparateNet: {
      input: {
        ...buckStage,
        elements: [
          { ...buckStage.elements[0], ground: 'power_ground' },
          ...buckStage.elements.filter((item) => item._tag !== 'resistor').slice(1),
        ],
      },
      reason: 'A circuit needs a ground reference.',
    },
    rejectsMissingGroundReference: {
      input: {
        title: 'floating',
        elements: [{ _tag: 'resistor', name: 'load', positive: 'a', negative: 'b', ohms: 1 }],
      },
      reason: 'A circuit needs a ground reference.',
    },
  } as const;

  it.effect('accepts a circuit whose only ground reference is a buck ground pin', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit(groundReferenceCases.acceptsBuckGroundPin.input);

      expect(circuit.elements.map((element) => element.name)).toEqual(
        groundReferenceCases.acceptsBuckGroundPin.expectedElements,
      );

      expect(circuitNodes(circuit)).toContain('ground');
    }),
  );

  it.effect('rejects a circuit whose buck ground pin sits on a net apart from ground', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        parseCircuit(groundReferenceCases.rejectsBuckGroundPinOnSeparateNet.input),
      );

      expect(error.message).toContain(
        groundReferenceCases.rejectsBuckGroundPinOnSeparateNet.reason,
      );
    }),
  );

  it.effect('rejects a circuit with no ground reference', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        parseCircuit(groundReferenceCases.rejectsMissingGroundReference.input),
      );

      expect(error.message).toContain(groundReferenceCases.rejectsMissingGroundReference.reason);
    }),
  );
});

describe('circuitNodes', () => {
  it.effect(
    'lists the buck input, output and ground nodes but not its internal setpoint node',
    () =>
      Effect.gen(function* () {
        const circuit = yield* parseCircuit(buckStage);

        expect([...circuitNodes(circuit)]).toEqual(['input', 'switch_node', 'ground', 'rail']);
      }),
  );
});
