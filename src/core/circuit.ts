import { Schema } from 'effect';
import type { Effect, SchemaAST } from 'effect';

// The engine joins names with "__" to make its own internal names, so a name may not contain one.
// ngspice copies each command into a fixed buffer of 1,024 bytes and overflows it on a longer one,
// so a name stays short enough for the longest deck line and alter command to fit.
export const maximumNameLength = 64;

const identifier = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z](?:_?[a-z\d])*$/), Schema.isMaxLength(maximumNameLength)),
);

export const groundNode = 'ground';

const positive = Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)));

const terminals = { name: identifier, positive: identifier, negative: identifier };

// ngspice raises a smaller resistance to this floor with only a warning, so the solve would use a
// value other than the circuit's.
const minimumOhms = 1e-12;

const resistance = Schema.Finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(minimumOhms)));

const resistor = Schema.TaggedStruct('resistor', { ...terminals, ohms: resistance });

const capacitor = Schema.TaggedStruct('capacitor', { ...terminals, farads: positive });

const hasDistinctTerminals = (item: {
  readonly positive: string;
  readonly negative: string;
}): boolean => item.positive !== item.negative;

// ngspice refuses a voltage source with one node on both ends, and such an inductor makes the solve
// singular.
const distinctTerminals = Schema.makeFilter(hasDistinctTerminals, {
  message: 'A voltage source or inductor needs two different nodes.',
});

const inductor = Schema.TaggedStruct('inductor', { ...terminals, henries: positive }).pipe(
  Schema.check(distinctTerminals),
);

const voltageSource = Schema.TaggedStruct('voltageSource', {
  ...terminals,
  volts: Schema.Finite,
}).pipe(Schema.check(distinctTerminals));

const fraction = positive.pipe(Schema.check(Schema.isLessThanOrEqualTo(1)));

const hasSeparatePins = (item: {
  readonly input: string;
  readonly output: string;
  readonly ground: string;
}): boolean =>
  item.input !== item.output && item.input !== item.ground && item.output !== item.ground;

const separatePins = Schema.makeFilter(hasSeparatePins, {
  message: 'A buck output needs separate input, output and ground nodes.',
});

const buckOutput = Schema.TaggedStruct('buckOutput', {
  name: identifier,
  input: identifier,
  output: identifier,
  ground: identifier,
  setpointVolts: positive,
  currentLimitAmps: positive,
  regulationSiemens: positive,
  undervoltageLockoutVolts: positive,
  efficiency: fraction,
  quiescentOhms: resistance,
}).pipe(Schema.check(separatePins));

// The Shockley equation with a series resistance.
const diode = Schema.TaggedStruct('diode', {
  name: identifier,
  anode: identifier,
  cathode: identifier,
  saturationAmps: positive,
  emission: positive,
  seriesOhms: resistance,
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (item: { readonly anode: string; readonly cathode: string }) => item.anode !== item.cathode,
      { message: 'A diode needs two different nodes.' },
    ),
  ),
);

const boostPins = ['supply', 'switchNode', 'output', 'feedback', 'enable', 'ground'] as const;

const hasSeparateBoostPins = (
  item: Readonly<Record<(typeof boostPins)[number], string>>,
): boolean => new Set(boostPins.map((pin) => item[pin])).size === boostPins.length;

const thermalVolts = 0.025_85;
const enableKneeAmps = 1e-4;

/** The saturation current of the junction that opens an enable pin at this offset. */
export const enableSaturationAmps = (offsetVolts: number): number =>
  enableKneeAmps * Math.exp(-offsetVolts / thermalVolts);

// A step-up regulator averaged over its switching cycle. The coil, the feedback divider and the
// rectifier are elements of their own. `output` is the cathode of the rectifier, because the regulator
// hands the stored energy straight to that node. Without a rectifier it is a node of its own.
const boostRegulator = Schema.TaggedStruct('boostRegulator', {
  name: identifier,
  supply: identifier,
  switchNode: identifier,
  output: identifier,
  feedback: identifier,
  enable: identifier,
  ground: identifier,
  referenceVolts: positive,
  currentLimitAmps: positive,
  regulationSiemens: positive,
  switchOhms: positive,
  undervoltageLockoutVolts: positive,
  overvoltageVolts: positive,
  enableThresholdVolts: positive,
  enableOffsetVolts: positive,
  enableOhms: resistance,
  feedbackOhms: resistance,
  switchLeakageOhms: resistance,
  efficiency: fraction,
  quiescentOhms: resistance,
}).pipe(
  Schema.check(
    Schema.makeFilter(hasSeparateBoostPins, {
      message: 'A boost regulator needs a separate node on each pin.',
    }),
  ),
);

const element = Schema.Union([
  resistor,
  capacitor,
  inductor,
  voltageSource,
  buckOutput,
  diode,
  boostRegulator,
]);

export const isSameElement: (left: CircuitElement, right: CircuitElement) => boolean =
  Schema.toEquivalence(element);

const hasUniqueNames = (elements: readonly { readonly name: string }[]): boolean => {
  const seen = new Set<string>();

  for (const item of elements) {
    if (seen.has(item.name)) {
      return false;
    }

    seen.add(item.name);
  }

  return true;
};

const uniqueNames = Schema.makeFilter(hasUniqueNames, { message: 'Element names must be unique.' });

const someTerminal = (item: CircuitElement, predicate: (node: string) => boolean): boolean => {
  if (item._tag === 'buckOutput') {
    return predicate(item.input) || predicate(item.output) || predicate(item.ground);
  }

  if (item._tag === 'boostRegulator') {
    return boostPins.some((pin) => predicate(item[pin]));
  }

  if (item._tag === 'diode') {
    return predicate(item.anode) || predicate(item.cathode);
  }

  return predicate(item.positive) || predicate(item.negative);
};

const forEachTerminal = (item: CircuitElement, visit: (node: string) => void): void => {
  someTerminal(item, (node) => {
    visit(node);

    return false;
  });
};

const isNonGround = (node: string): boolean => node !== groundNode;

const hasNodeBesidesGround = (elements: readonly CircuitElement[]): boolean => {
  for (const item of elements) {
    if (someTerminal(item, isNonGround)) {
      return true;
    }
  }

  return false;
};

const nodeBesidesGround = Schema.makeFilter(hasNodeBesidesGround, {
  message: 'A circuit needs a node other than ground.',
});

const isGround = (node: string): boolean => node === groundNode;

const hasGroundReference = (elements: readonly CircuitElement[]): boolean => {
  for (const item of elements) {
    if (someTerminal(item, isGround)) {
      return true;
    }
  }

  return false;
};

const groundReference = Schema.makeFilter(hasGroundReference, {
  message: 'A circuit needs a ground reference.',
});

const elements = Schema.NonEmptyArray(element);

export const parseElements: (
  input: unknown,
) => Effect.Effect<readonly CircuitElement[], Schema.SchemaError> = Schema.decodeUnknownEffect(
  Schema.Array(element),
);

const checkedElements = elements.pipe(
  Schema.check(uniqueNames),
  Schema.check(nodeBesidesGround),
  Schema.check(groundReference),
);

const circuit = Schema.Struct({
  title: identifier,
  elements: checkedElements,
}).pipe(Schema.brand('Circuit'));

export type Circuit = typeof circuit.Type;

export type CircuitElement = typeof element.Type;

export const parseCircuit: (
  input: unknown,
  options?: SchemaAST.ParseOptions,
) => Effect.Effect<Circuit, Schema.SchemaError> = Schema.decodeUnknownEffect(circuit);

export const circuitNodes = (target: Circuit): ReadonlySet<string> => {
  const nodes = new Set<string>();

  for (const item of target.elements) {
    forEachTerminal(item, (node) => {
      nodes.add(node);
    });
  }

  return nodes;
};

const conductingNodes = (item: CircuitElement): readonly string[] => {
  const nodes: string[] = [];

  if (item._tag !== 'capacitor') {
    forEachTerminal(item, (node) => {
      nodes.push(node);
    });
  }

  return nodes;
};

/**
 * Leave out what no direct current can reach from ground. Its voltage is undefined, and it makes
 * the solve of the whole circuit singular.
 */
export const withoutFloating = (items: readonly CircuitElement[]): readonly CircuitElement[] => {
  const groups = items.map(conductingNodes);
  const held = new Set([groundNode]);
  let size = 0;

  while (size !== held.size) {
    size = held.size;

    const reached = groups.filter((nodes) => nodes.some((node) => held.has(node)));

    for (const node of reached.flat()) {
      held.add(node);
    }
  }

  return items.filter((item) => !someTerminal(item, (node) => !held.has(node)));
};
