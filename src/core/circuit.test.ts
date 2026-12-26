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

const diode = {
  _tag: 'diode',
  name: 'rectifier',
  anode: 'switch_node',
  cathode: 'boosted',
  saturationAmps: 2e-6,
  emission: 1.05,
  seriesOhms: 0.2,
};

const boost = {
  _tag: 'boostRegulator',
  name: 'boost',
  supply: 'rail',
  switchNode: 'boost_switch',
  output: 'boosted',
  feedback: 'divider',
  enable: 'enable',
  ground: 'ground',
  referenceVolts: 1.25,
  currentLimitAmps: 0.75,
  regulationSiemens: 10,
  switchOhms: 1.1,
  undervoltageLockoutVolts: 2.1,
  overvoltageVolts: 29,
  enableThresholdVolts: 1,
  enableOffsetVolts: 0.65,
  enableOhms: 40e3,
  feedbackOhms: 28e6,
  switchLeakageOhms: 500e6,
  efficiency: 0.8,
  quiescentOhms: 1200,
};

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

  it.effect.each([
    ['a diode across one node', { ...diode, cathode: 'switch_node' }, 'A diode needs two'],
    [
      'a boost whose output is its switch node',
      { ...boost, output: 'boost_switch' },
      'on each pin',
    ],
    ['a boost whose enable is its supply', { ...boost, enable: 'rail' }, 'on each pin'],
    ['a boost that makes power', { ...boost, efficiency: 1.01 }, 'less than or equal to 1'],
  ] as const)('rejects %s', ([, element, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseCircuit(withElement(element)));

      expect(error.message).toContain(reason);
    }),
  );

  const groundReferenceCases: readonly {
    readonly title: string;
    readonly input: unknown;
    readonly expectedElements: readonly string[] | undefined;
    readonly reason: string | undefined;
  }[] = [
    {
      title: 'accepts a circuit whose only ground reference is a buck ground pin',
      input: {
        ...buckStage,
        elements: buckStage.elements.filter((item) => item._tag !== 'resistor'),
      },
      expectedElements: ['buck', 'output_inductor'],
      reason: undefined,
    },
    {
      title: 'rejects a circuit with no ground reference',
      input: {
        title: 'floating',
        elements: [{ _tag: 'resistor', name: 'load', positive: 'a', negative: 'b', ohms: 1 }],
      },
      expectedElements: undefined,
      reason: 'A circuit needs a ground reference.',
    },
  ];

  it.effect.each(groundReferenceCases)('$title', ({ input, expectedElements, reason }) =>
    Effect.gen(function* () {
      if (reason === undefined) {
        const circuit = yield* parseCircuit(input);

        expect(circuit.elements.map((element) => element.name)).toEqual(expectedElements);
        expect(circuitNodes(circuit)).toContain('ground');

        return;
      }

      const error = yield* Effect.flip(parseCircuit(input));

      expect(error.message).toContain(reason);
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

  it.effect('lists every pin of a boost regulator and a diode', () =>
    Effect.gen(function* () {
      const circuit = yield* parseCircuit({ title: 'boost', elements: [boost, diode] });

      const nodes = Array.from(circuitNodes(circuit));

      expect(nodes.toSorted()).toEqual([
        'boost_switch',
        'boosted',
        'divider',
        'enable',
        'ground',
        'rail',
        'switch_node',
      ]);
    }),
  );
});
