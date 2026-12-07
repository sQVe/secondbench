import { Schema } from 'effect';

// The engine joins names with "__" to make its own internal names, so a name may not contain one.
const identifier = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z](?:_?[a-z\d])*$/)));

export const groundNode = 'ground';

const positive = Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)));

const terminals = { name: identifier, positive: identifier, negative: identifier };

const resistor = Schema.TaggedStruct('resistor', { ...terminals, ohms: positive });

const capacitor = Schema.TaggedStruct('capacitor', { ...terminals, farads: positive });

const inductor = Schema.TaggedStruct('inductor', { ...terminals, henries: positive });

const voltageSource = Schema.TaggedStruct('voltageSource', { ...terminals, volts: Schema.Finite });

const buckOutput = Schema.TaggedStruct('buckOutput', {
  name: identifier,
  output: identifier,
  setpointVolts: positive,
  currentLimitAmps: positive,
  regulationSiemens: positive,
});

const element = Schema.Union([resistor, capacitor, inductor, voltageSource, buckOutput]);

const hasUniqueNames = (elements: readonly { readonly name: string }[]): boolean =>
  new Set(elements.map((item) => item.name)).size === elements.length;

const uniqueNames = Schema.makeFilter(hasUniqueNames, { message: 'Element names must be unique.' });

const terminalsOf = (item: CircuitElement): readonly string[] =>
  item._tag === 'buckOutput' ? [item.output] : [item.positive, item.negative];

const hasNodeBesidesGround = (elements: readonly CircuitElement[]): boolean =>
  elements.flatMap(terminalsOf).some((node) => node !== groundNode);

const nodeBesidesGround = Schema.makeFilter(hasNodeBesidesGround, {
  message: 'A circuit needs a node other than ground.',
});

// ngspice refuses a voltage source with one node on both ends, and such an inductor makes the solve
// singular.
const fixesBranchVoltage = (
  item: CircuitElement,
): item is Extract<CircuitElement, { _tag: 'voltageSource' | 'inductor' }> =>
  item._tag === 'voltageSource' || item._tag === 'inductor';

const isShortedSource = (item: CircuitElement): boolean =>
  fixesBranchVoltage(item) && item.positive === item.negative;

const hasNoShortedSource = (elements: readonly CircuitElement[]): boolean =>
  !elements.some(isShortedSource);

const noShortedSource = Schema.makeFilter(hasNoShortedSource, {
  message: 'A voltage source or inductor needs two different nodes.',
});

// A buck output drives its setpoint from ground inside the deck, so it is a ground reference too.
const isGroundReference = (item: CircuitElement): boolean =>
  item._tag === 'buckOutput' || terminalsOf(item).includes(groundNode);

const hasGroundReference = (elements: readonly CircuitElement[]): boolean =>
  elements.some(isGroundReference);

const groundReference = Schema.makeFilter(hasGroundReference, {
  message: 'A circuit needs a ground reference.',
});

const elements = Schema.NonEmptyArray(element);

const checkedElements = elements.pipe(
  Schema.check(uniqueNames),
  Schema.check(nodeBesidesGround),
  Schema.check(noShortedSource),
  Schema.check(groundReference),
);

const circuit = Schema.Struct({
  title: identifier,
  elements: checkedElements,
}).pipe(Schema.brand('Circuit'));

export type Circuit = typeof circuit.Type;

export type CircuitElement = typeof element.Type;

export const parseCircuit = Schema.decodeUnknownEffect(circuit);

export const isPositiveValue = Schema.is(positive);

export const circuitNodes = (target: Circuit): ReadonlySet<string> =>
  new Set(target.elements.flatMap(terminalsOf));

export const circuitResistors = (target: Circuit): ReadonlySet<string> => {
  const resistors = target.elements.filter((item) => item._tag === 'resistor');

  return new Set(resistors.map((item) => item.name));
};
