import { describe, expect, it } from '@effect/vitest';
import { Effect, Exit } from 'effect';

import { parseCircuit } from './circuit.ts';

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
      const exit = yield* Effect.exit(parseCircuit(withElement(resistor({ name }))));

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect('rejects a node name that carries deck text', () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        parseCircuit(withElement(resistor({ positive: 'rail\n.endc' }))),
      );

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects a resistance of %s ohms',
    (ohms) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(parseCircuit(withElement(resistor({ ohms }))));

        expect(Exit.isFailure(exit)).toBe(true);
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
            _tag: 'voltageSource',
            name: 'first',
            positive: 'ground',
            negative: 'ground',
            volts: 1,
          },
        ],
      };

      const error = yield* Effect.flip(parseCircuit(shorted));

      expect(error.message).toContain('A circuit needs a node other than ground.');
    }),
  );
});
