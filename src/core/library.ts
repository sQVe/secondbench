import { Effect, Schema } from 'effect';

import { boardFace } from './board.ts';
import type { Board, Pad } from './board.ts';
import {
  enableSaturationAmps,
  groundNode,
  parseCircuit,
  parseElements,
  withoutFloating,
} from './circuit.ts';
import type { Circuit, CircuitElement } from './circuit.ts';

/** What the bench did to the board. An open part conducts nothing. */
export interface BoardState {
  readonly supplyVolts: number | undefined;
  readonly openParts: ReadonlySet<string>;
}

export interface BoardCircuit {
  readonly circuit: Circuit;
  /** Find the node of a net. A net without a modelled part has none. */
  readonly nodeOf: (net: string) => string | undefined;
}

/** A board without its supply, for a meter that brings its own source. */
export interface UnpoweredBoard {
  readonly elements: readonly CircuitElement[];
  readonly nodeOf: (net: string) => string | undefined;
}

interface PlacedPart {
  /** A pad number that sits on more than one net names no single node. */
  readonly isSplit: boolean;
  readonly value: string;
  readonly nets: ReadonlyMap<string, string>;
}

type BoostModel = Extract<PartModel, { kind: 'boostRegulator' }>;

type BoostPins = Readonly<Record<keyof BoostModel['pins'], string>>;

const text = Schema.String.pipe(Schema.check(Schema.isMinLength(1)));

const hasSource = (item: { readonly provenance: string; readonly url?: string }): boolean =>
  item.provenance === 'estimated' || item.url !== undefined;

const modelValue = Schema.Struct({
  value: Schema.Finite,
  provenance: Schema.Literals(['datasheet', 'ibis', 'measured', 'estimated', 'vendor-reference']),
  basis: text,
  url: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isPattern(/^https:\/\/\S+$/)))),
  /** The lowest and highest value that a source still allows. */
  bounds: Schema.optionalKey(Schema.Tuple([Schema.Finite, Schema.Finite])),
}).pipe(
  Schema.check(
    Schema.makeFilter(hasSource, { message: 'A value without a source is an estimate.' }),
  ),
);

export type ModelValue = typeof modelValue.Type;

const partModel = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('boostRegulator'),
    part: text,
    pins: Schema.Struct({
      supply: text,
      switchNode: text,
      feedback: text,
      enable: text,
      ground: text,
    }),
    values: Schema.Struct({
      referenceVolts: modelValue,
      currentLimitAmps: modelValue,
      regulationSiemens: modelValue,
      switchOhms: modelValue,
      undervoltageLockoutVolts: modelValue,
      overvoltageVolts: modelValue,
      enableThresholdVolts: modelValue,
      enableOffsetVolts: modelValue,
      enableOhms: modelValue,
      feedbackOhms: modelValue,
      switchLeakageOhms: modelValue,
      efficiency: modelValue,
      quiescentOhms: modelValue,
      idleSupplyOhms: modelValue,
      junctionAmps: modelValue,
      junctionOhms: modelValue,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal('diode'),
    part: text,
    pins: Schema.Struct({ anode: text, cathode: text }),
    values: Schema.Struct({
      saturationAmps: modelValue,
      emission: modelValue,
      seriesOhms: modelValue,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal('inductor'),
    part: text,
    pins: Schema.Struct({ positive: text, negative: text }),
    values: Schema.Struct({ windingOhms: modelValue }),
  }),
]);

export type PartModel = typeof partModel.Type;

export const parsePartModel: (input: unknown) => Effect.Effect<PartModel, Schema.SchemaError> =
  Schema.decodeUnknownEffect(partModel);

const reference = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z]{1,3}\d{1,4}$/)));

const wiring = Schema.Struct({
  /** Nets of the layout. */
  ground: text,
  supply: text,
  /** The pads that each solder bridge joins as delivered. */
  jumpers: Schema.Record(reference, Schema.Array(Schema.Tuple([text, text]))),
  /** The model of each part. A resistor or capacitor takes its value from the layout. */
  parts: Schema.Record(
    reference,
    Schema.Struct({
      model: text,
      /** The diode through which a boost regulator feeds its output. */
      rectifier: Schema.optionalKey(reference),
    }),
  ),
  /** Why a part has no model. */
  unmodelled: Schema.Record(reference, text),
});

export type Wiring = typeof wiring.Type;

export const parseWiring: (input: unknown) => Effect.Effect<Wiring, Schema.SchemaError> =
  Schema.decodeUnknownEffect(wiring);

export class BoardCircuitInvalid extends Schema.TaggedError<
  BoardCircuitInvalid,
  { readonly brand: unique symbol }
>()('BoardCircuitInvalid', { reason: Schema.String }) {}

const exponents: Readonly<Record<string, number>> = {
  p: -12,
  n: -9,
  u: -6,
  µ: -6,
  m: -3,
  '': 0,
  k: 3,
  M: 6,
};

/** Read a value such as `4.7k`, `1.0uF` or `10uH`. */
export const parseValue = (written: string, unit: '' | 'F' | 'H'): number | undefined => {
  const match = /^(?<digits>\d+(?:\.\d+)?)(?<prefix>[pnuµmkM]?)(?<unit>[FH]?)$/u.exec(written);
  const exponent = exponents[match?.groups?.['prefix'] ?? ''];

  return match?.groups?.['unit'] === unit && exponent !== undefined
    ? Number(`${match.groups['digits']}e${exponent}`)
    : undefined;
};

const placedParts = (board: Board): ReadonlyMap<string, PlacedPart> => {
  const placed = new Map<string, { value: string; nets: Map<string, string>; isSplit: boolean }>();

  for (const part of [false, true].flatMap((back) => boardFace(board, back).parts)) {
    const pads = part.pads.filter((pad: Pad) => pad.number !== '' && pad.net !== '');

    if (pads.length > 0) {
      const known = placed.get(part.reference) ?? {
        value: part.value,
        nets: new Map(),
        isSplit: false,
      };

      for (const pad of pads) {
        known.isSplit ||= (known.nets.get(pad.number) ?? pad.net) !== pad.net;
        known.nets.set(pad.number, pad.net);
      }

      placed.set(part.reference, known);
    }
  }

  return placed;
};

const plainPins = { positive: '1', negative: '2' };

const invalid = (reason: string) => new BoardCircuitInvalid({ reason });

const checkWiring = (
  placed: ReadonlyMap<string, PlacedPart>,
  { jumpers, parts, unmodelled }: Wiring,
  state: { readonly openParts: ReadonlySet<string> },
) => {
  const named = [jumpers, parts, unmodelled].flatMap((group) => Object.keys(group));
  const missing = Array.from(placed.keys()).filter((name) => !named.includes(name));
  const unknown = named.filter((name) => !placed.has(name));
  const repeated = named.filter((name, index) => named.indexOf(name) !== index);
  const notOpenable = Array.from(state.openParts).filter((name) => parts[name] === undefined);

  const split = Array.from(placed.keys()).filter(
    (name) => unmodelled[name] === undefined && placed.get(name)?.isSplit === true,
  );

  const problems = [
    ['The wiring leaves out', missing],
    ['The layout has no', unknown],
    ['The wiring names twice', repeated],
    ['No model can open', notOpenable],
    ['One pad number has two nets on', split],
  ] as const;

  const problem = problems.find(([, names]) => names.length > 0);

  return problem === undefined
    ? Effect.void
    : Effect.fail(invalid(`${problem[0]} ${problem[1].join(', ')}.`));
};

const rename = (groups: Map<string, number>, from: number, to: number) => {
  for (const [net, group] of groups) {
    if (group === from) {
      groups.set(net, to);
    }
  }
};

/** Give each group of joined nets one node. Names from the layout never reach the circuit. */
const joinNets = (
  placed: ReadonlyMap<string, PlacedPart>,
  { jumpers }: Wiring,
  groundNet: string,
) =>
  Effect.gen(function* () {
    const nets = Array.from(placed.values()).flatMap((part) => Array.from(part.nets.values()));
    const separateNets = Array.from(new Set(nets));
    const groups = new Map(separateNets.map((net, index) => [net, index]));

    const groupOf = (name: string, pin: string) => {
      const net = placed.get(name)?.nets.get(pin);

      return net === undefined ? undefined : groups.get(net);
    };

    for (const [name, bridges] of Object.entries(jumpers)) {
      for (const [from, to] of bridges) {
        const kept = groupOf(name, from);
        const joined = groupOf(name, to);

        if (kept === undefined || joined === undefined) {
          return yield* invalid(`${name} has no pads ${from} and ${to} to join.`);
        }

        rename(groups, joined, kept);
      }
    }

    const groundGroup = groups.get(groundNet);

    if (groundGroup === undefined) {
      return yield* invalid(`The layout has no net ${groundNet}.`);
    }

    return (net: string) => {
      const group = groups.get(net);

      if (group === undefined) {
        return undefined;
      }

      return group === groundGroup ? groundNode : `net_${group}`;
    };
  });

const plainValues = (values: Readonly<Record<string, { readonly value: number }>>) => {
  const numbers = Object.entries(values).map(([name, { value }]) => [name, value] as const);

  return Object.fromEntries(numbers);
};

// What a regulator without its supply lets through: the leakage of its pins, the junction behind its
// enable pin, and the junctions of its substrate, which conduct once a pin falls below ground.
const idleRegulator = (name: string, pins: BoostPins, { values }: BoostModel) => {
  const { ground } = pins;

  const leak = (pin: 'supply' | 'switchNode' | 'feedback', { value: ohms }: ModelValue) => ({
    _tag: 'resistor',
    name: `${name}_${pin.toLowerCase()}`,
    positive: pins[pin],
    negative: ground,
    ohms,
  });

  const junction = (pin: 'supply' | 'switchNode' | 'feedback' | 'enable') => ({
    _tag: 'diode',
    name: `${name}_${pin.toLowerCase()}_junction`,
    anode: ground,
    cathode: pins[pin],
    saturationAmps: values.junctionAmps.value,
    emission: 1,
    seriesOhms: values.junctionOhms.value,
  });

  return [
    leak('supply', values.idleSupplyOhms),
    leak('switchNode', values.switchLeakageOhms),
    leak('feedback', values.feedbackOhms),
    {
      _tag: 'diode',
      name: `${name}_enable`,
      anode: pins.enable,
      cathode: ground,
      saturationAmps: enableSaturationAmps(values.enableOffsetVolts.value),
      emission: 1,
      seriesOhms: values.enableOhms.value,
    },
    junction('supply'),
    junction('switchNode'),
    junction('feedback'),
    junction('enable'),
  ];
};

/** Turn the parts of a board into elements. An idle board has no supply. */
const readBoard = Effect.fnUntraced(function* (
  board: Board,
  boardWiring: Wiring,
  models: ReadonlyMap<string, PartModel>,
  state: { readonly openParts: ReadonlySet<string> },
  { groundNet, isIdle }: { readonly groundNet: string; readonly isIdle: boolean },
) {
  const placed = placedParts(board);

  yield* checkWiring(placed, boardWiring, state);

  const nodeOf = yield* joinNets(placed, boardWiring, groundNet);

  const pinNode = (name: string, pin: string) => {
    const net = placed.get(name)?.nets.get(pin);
    const node = net === undefined ? undefined : nodeOf(net);

    return node === undefined
      ? Effect.fail(invalid(`${name} has no pad ${pin} on a net.`))
      : Effect.succeed(node);
  };

  const written = (name: string, unit: '' | 'F' | 'H') => {
    const value = placed.get(name)?.value ?? '';
    const parsed = parseValue(value, unit);

    return parsed === undefined || parsed <= 0
      ? Effect.fail(invalid(`${name} has no readable value above zero.`))
      : Effect.succeed(parsed);
  };

  const twoPins = (name: string, pins: { positive: string; negative: string }) =>
    Effect.all({
      positive: pinNode(name, pins.positive),
      negative: pinNode(name, pins.negative),
    });

  const outputNode = Effect.fnUntraced(function* (name: string, rectifier: string | undefined) {
    const diode = models.get(boardWiring.parts[rectifier ?? '']?.model ?? '');

    if (rectifier === undefined || diode?.kind !== 'diode') {
      return yield* invalid(`${name} needs a diode as its rectifier.`);
    }

    // Without its rectifier the regulator still works, but its power reaches nothing.
    if (state.openParts.has(rectifier)) {
      return `${name.toLowerCase()}_unloaded`;
    }

    return yield* pinNode(rectifier, diode.pins.cathode);
  });

  const elementsOf = Effect.fnUntraced(function* (placedAs: string, part: Wiring['parts'][string]) {
    const name = placedAs.toLowerCase();

    if (part.model === 'resistor') {
      const ohms = yield* written(placedAs, '');

      return [{ _tag: 'resistor', name, ...(yield* twoPins(placedAs, plainPins)), ohms }];
    }

    if (part.model === 'capacitor') {
      const farads = yield* written(placedAs, 'F');

      return [{ _tag: 'capacitor', name, ...(yield* twoPins(placedAs, plainPins)), farads }];
    }

    const model = models.get(part.model);

    if (model === undefined) {
      return yield* invalid(`${placedAs} names the unknown model ${part.model}.`);
    }

    if (model.kind === 'diode') {
      const anode = yield* pinNode(placedAs, model.pins.anode);
      const cathode = yield* pinNode(placedAs, model.pins.cathode);

      return [{ _tag: 'diode', name, anode, cathode, ...plainValues(model.values) }];
    }

    if (model.kind === 'inductor') {
      const { positive, negative } = yield* twoPins(placedAs, model.pins);
      const henries = yield* written(placedAs, 'H');
      const winding = `${name}_winding`;
      const ohms = model.values.windingOhms.value;

      return [
        { _tag: 'inductor', name, positive, negative: winding, henries },
        { _tag: 'resistor', name: winding, positive: winding, negative, ohms },
      ];
    }

    const pins = yield* Effect.all({
      supply: pinNode(placedAs, model.pins.supply),
      switchNode: pinNode(placedAs, model.pins.switchNode),
      feedback: pinNode(placedAs, model.pins.feedback),
      enable: pinNode(placedAs, model.pins.enable),
      ground: pinNode(placedAs, model.pins.ground),
    });

    if (isIdle) {
      return idleRegulator(name, pins, model);
    }

    const output = yield* outputNode(placedAs, part.rectifier);

    return [{ _tag: 'boostRegulator', name, ...pins, output, ...plainValues(model.values) }];
  });

  const fitted = Object.entries(boardWiring.parts).filter(([name]) => !state.openParts.has(name));
  const elements = yield* Effect.forEach(fitted, ([name, part]) => elementsOf(name, part));

  return { elements: elements.flat(), nodeOf };
});

/** Build the circuit of a board from the nets of its layout, its wiring and the part models. */
export const boardCircuit = Effect.fn('library.boardCircuit')(function* (
  board: Board,
  boardWiring: Wiring,
  models: ReadonlyMap<string, PartModel>,
  state: BoardState,
): Effect.fn.Return<BoardCircuit, BoardCircuitInvalid | Schema.SchemaError> {
  const { elements, nodeOf } = yield* readBoard(board, boardWiring, models, state, {
    groundNet: boardWiring.ground,
    isIdle: false,
  });

  const supplyNode = nodeOf(boardWiring.supply);

  if (supplyNode === undefined) {
    return yield* invalid(`The layout has no net ${boardWiring.supply}.`);
  }

  const supply =
    state.supplyVolts === undefined
      ? []
      : [
          {
            _tag: 'voltageSource',
            name: 'bench_supply',
            positive: supplyNode,
            negative: groundNode,
            volts: state.supplyVolts,
          },
        ];

  const title = 'board';
  const whole = yield* parseCircuit({ title, elements: [...supply, ...elements] });
  const held = withoutFloating(whole.elements);

  if (held.length === 0) {
    return yield* invalid('No part of the board has a path to ground.');
  }

  const circuit = yield* parseCircuit({ title, elements: held });

  return { circuit, nodeOf };
});

/**
 * Build a board that has no power. Any net can be its ground. A meter takes the net of its
 * black lead, so the parts it probes need no other path to ground.
 */
export const unpoweredBoard = Effect.fn('library.unpoweredBoard')(function* (
  board: Board,
  boardWiring: Wiring,
  models: ReadonlyMap<string, PartModel>,
  openParts: ReadonlySet<string>,
  groundNet: string,
): Effect.fn.Return<UnpoweredBoard, BoardCircuitInvalid | Schema.SchemaError> {
  const read = yield* readBoard(
    board,
    boardWiring,
    models,
    { openParts },
    {
      groundNet,
      isIdle: true,
    },
  );

  return { ...read, elements: yield* parseElements(read.elements) };
});
