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

const element = Schema.Union([resistor, capacitor, inductor, voltageSource, buckOutput]);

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

const elementHasNonGround = (item: CircuitElement): boolean => {
  if (item._tag === 'buckOutput') {
    return item.input !== groundNode || item.output !== groundNode || item.ground !== groundNode;
  }

  return item.positive !== groundNode || item.negative !== groundNode;
};

const hasNodeBesidesGround = (elements: readonly CircuitElement[]): boolean => {
  for (const item of elements) {
    if (elementHasNonGround(item)) {
      return true;
    }
  }

  return false;
};

const nodeBesidesGround = Schema.makeFilter(hasNodeBesidesGround, {
  message: 'A circuit needs a node other than ground.',
});

const isGroundReference = (item: CircuitElement): boolean => {
  if (item._tag === 'buckOutput') {
    return item.input === groundNode || item.output === groundNode || item.ground === groundNode;
  }

  return item.positive === groundNode || item.negative === groundNode;
};

const hasGroundReference = (elements: readonly CircuitElement[]): boolean => {
  for (const item of elements) {
    if (isGroundReference(item)) {
      return true;
    }
  }

  return false;
};

const groundReference = Schema.makeFilter(hasGroundReference, {
  message: 'A circuit needs a ground reference.',
});

const elements = Schema.NonEmptyArray(element);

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
    if (item._tag === 'buckOutput') {
      nodes.add(item.input);
      nodes.add(item.output);
      nodes.add(item.ground);
    } else {
      nodes.add(item.positive);
      nodes.add(item.negative);
    }
  }

  return nodes;
};
