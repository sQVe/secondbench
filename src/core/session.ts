import { Result, Schema } from 'effect';
import type { Effect } from 'effect';

import type {
  Action,
  FinishOutcome,
  Leads,
  MeterMode,
  PlayerBench,
  Reading,
  Refusal,
  Shortfall,
} from './api.ts';
import type { BoardState } from './library.ts';

export type SessionEvent =
  | { readonly _tag: 'powerSwitched'; readonly on: boolean }
  | { readonly _tag: 'leadPlaced'; readonly lead: keyof Leads; readonly pad: string | null }
  | { readonly _tag: 'meterSet'; readonly mode: MeterMode }
  | { readonly _tag: 'partRemoved'; readonly part: string }
  | { readonly _tag: 'partFitted'; readonly part: string }
  | { readonly _tag: 'readingTaken'; readonly reading: Reading }
  | { readonly _tag: 'finishChecked'; readonly outcome: FinishOutcome };

interface TakenReading {
  readonly reading: Reading;
  readonly leads: Leads;
  readonly isPowered: boolean;
  /** How many times a part had been removed or fitted. */
  readonly reworks: number;
}

export interface SessionState {
  readonly isPowered: boolean;
  readonly meterMode: MeterMode;
  readonly leads: Leads;
  readonly removedParts: ReadonlySet<string>;
  readonly fittedParts: ReadonlySet<string>;
  readonly reworks: number;
  readonly readings: readonly TakenReading[];
  /** The last reading, while it still belongs to the bench as it stands. */
  readonly reading: Reading | null;
  readonly finish: FinishOutcome | null;
}

/** What the layout allows, whatever the fault is. */
export interface BenchLimits {
  readonly pads: ReadonlySet<string>;
  readonly reworkableParts: ReadonlySet<string>;
}

type Rework = Extract<Action, { _tag: 'removePart' | 'fitPart' }>;

interface GoalNodes {
  readonly goal: string;
  readonly ground: string;
}

const text = Schema.String.pipe(Schema.check(Schema.isMinLength(1)));

const goal = Schema.Struct({
  net: text,
  ground: text,
  minVolts: Schema.Finite,
  maxVolts: Schema.Finite,
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (item: { readonly minVolts: number; readonly maxVolts: number }) =>
        item.minVolts <= item.maxVolts,
      { message: 'A goal needs its minimum at or below its maximum.' },
    ),
  ),
);

const repairCase = Schema.Struct({
  title: text,
  complaint: text,
  supplyVolts: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
  /** The fault: parts that conduct nothing until a new part replaces them. */
  openParts: Schema.NonEmptyArray(text),
  /** What a repaired board reads. */
  goal,
});

export type RepairCase = typeof repairCase.Type;

export const parseRepairCase: (input: unknown) => Effect.Effect<RepairCase, Schema.SchemaError> =
  Schema.decodeUnknownEffect(repairCase);

const newSession: SessionState = {
  isPowered: false,
  meterMode: 'volts',
  leads: { red: null, black: null },
  removedParts: new Set(),
  fittedParts: new Set(),
  reworks: 0,
  readings: [],
  reading: null,
  finish: null,
};

const without = (parts: ReadonlySet<string>, part: string): ReadonlySet<string> => {
  const kept = Array.from(parts).filter((item) => item !== part);

  return new Set(kept);
};

const withPart = (parts: ReadonlySet<string>, part: string): ReadonlySet<string> =>
  new Set([...parts, part]);

const applyEvent = (state: SessionState, event: SessionEvent): SessionState => {
  const changed = { ...state, reading: null, finish: null };

  switch (event._tag) {
    case 'powerSwitched':
      return { ...changed, isPowered: event.on };

    case 'leadPlaced':
      return { ...changed, leads: { ...state.leads, [event.lead]: event.pad } };

    case 'meterSet':
      return { ...changed, meterMode: event.mode };

    case 'partRemoved':
      return {
        ...changed,
        removedParts: withPart(state.removedParts, event.part),
        fittedParts: without(state.fittedParts, event.part),
        reworks: state.reworks + 1,
      };

    case 'partFitted':
      return {
        ...changed,
        removedParts: without(state.removedParts, event.part),
        fittedParts: withPart(state.fittedParts, event.part),
        reworks: state.reworks + 1,
      };

    case 'readingTaken': {
      const { isPowered, leads, reworks } = state;
      const { reading } = event;
      const taken = { reading, leads, isPowered, reworks };

      return { ...state, reading, readings: [...state.readings, taken] };
    }

    case 'finishChecked':
      return { ...state, finish: event.outcome };

    default:
      return event satisfies never;
  }
};

/** The state of a session is this fold of its events and nothing else. */
export const foldSession = (events: readonly SessionEvent[]): SessionState => {
  let state = newSession;

  for (const event of events) {
    state = applyEvent(state, event);
  }

  return state;
};

const reworkRefusal = (
  state: SessionState,
  action: Rework,
  limits: BenchLimits,
): Refusal | undefined => {
  const { part } = action;

  if (!limits.reworkableParts.has(part)) {
    return 'notReworkable';
  }

  if (state.isPowered) {
    return 'powerOn';
  }

  const isMissing = state.removedParts.has(part);

  if (action._tag === 'removePart') {
    return isMissing ? 'partMissing' : undefined;
  }

  return isMissing ? undefined : 'partPresent';
};

/** Turn an action other than `finish` into its event, or refuse it. */
export const decide = (
  state: SessionState,
  action: Exclude<Action, { _tag: 'finish' }>,
  limits: BenchLimits,
): Result.Result<SessionEvent, Refusal> => {
  if (action._tag === 'switchPower') {
    return Result.succeed({ _tag: 'powerSwitched', on: action.on });
  }

  if (action._tag === 'setMeter') {
    return Result.succeed({ _tag: 'meterSet', mode: action.mode });
  }

  if (action._tag === 'placeLead') {
    const { lead, pad } = action;

    return pad === null || limits.pads.has(pad)
      ? Result.succeed({ _tag: 'leadPlaced', lead, pad })
      : Result.fail('noSuchPad');
  }

  const refusal = reworkRefusal(state, action, limits);

  if (refusal !== undefined) {
    return Result.fail(refusal);
  }

  const event = action._tag === 'removePart' ? 'partRemoved' : 'partFitted';

  return Result.succeed({ _tag: event, part: action.part });
};

/** The board as the simulation sees it, fault included. */
export const boardStateOf = (state: SessionState, repair: RepairCase): BoardState => {
  const faulty = repair.openParts.filter((part) => !state.fittedParts.has(part));

  return {
    supplyVolts: state.isPowered ? repair.supplyVolts : undefined,
    openParts: new Set([...state.removedParts, ...faulty]),
  };
};

const meetsGoal = (volts: number | null | undefined, { goal: wanted }: RepairCase): boolean =>
  typeof volts === 'number' && volts >= wanted.minVolts && volts <= wanted.maxVolts;

const shownReadings = 10;

/** Whether the red lead was on the goal, the black one, or neither. */
const goalContacts = (
  leads: Leads,
  { goal: wanted, ground }: GoalNodes,
  nodeOf: (pad: string) => string | undefined,
): 'straight' | 'swapped' | 'elsewhere' => {
  const red = leads.red === null ? undefined : nodeOf(leads.red);
  const black = leads.black === null ? undefined : nodeOf(leads.black);

  if (red === wanted && black === ground) {
    return 'straight';
  }

  return red === ground && black === wanted ? 'swapped' : 'elsewhere';
};

/** The voltage as if the red lead were on the goal. */
const goalVolts = (volts: number | null, contacts: 'straight' | 'swapped'): number | null =>
  volts !== null && contacts === 'swapped' ? -volts : volts;

/**
 * Check the readings that the learner took. `nodeOf` finds the node under a pad, so another pad on
 * the same metal counts too, and swapped leads count with the opposite sign.
 */
export const judgeEvidence = (
  state: SessionState,
  repair: RepairCase,
  nodes: GoalNodes,
  nodeOf: (pad: string) => string | undefined,
): Extract<FinishOutcome, { _tag: 'needsEvidence' }> | undefined => {
  const judged = state.readings.map((taken) => {
    const { reading, leads, isPowered, reworks } = taken;
    const contacts = goalContacts(leads, nodes, nodeOf);
    const shortfalls: Shortfall[] = [];

    if (reading._tag !== 'volts') {
      shortfalls.push('notVolts');
    }

    if (!isPowered) {
      shortfalls.push('powerOff');
    }

    if (reworks !== state.reworks) {
      shortfalls.push('beforeRework');
    }

    if (contacts === 'elsewhere') {
      shortfalls.push('otherContacts');
    } else if (isPowered && reading._tag === 'volts') {
      const volts = goalVolts(reading.volts, contacts);

      if (!meetsGoal(volts, repair)) {
        shortfalls.push('outsideGoal');
      }
    }

    return { reading, leads, shortfalls };
  });

  return judged.some((item) => item.shortfalls.length === 0)
    ? undefined
    : { _tag: 'needsEvidence', readings: judged.slice(-shownReadings) };
};

/** The board works when every part is in place and the powered board meets the goal by itself. */
export const judgeBoard = (
  state: SessionState,
  repair: RepairCase,
  volts: number | undefined,
): FinishOutcome =>
  state.removedParts.size === 0 && meetsGoal(volts, repair)
    ? { _tag: 'repaired' }
    : { _tag: 'boardFails' };

/** Everything the browser may see. The fault and the voltages of unprobed nets stay behind. */
export const projectSession = (
  state: SessionState,
  { title, complaint }: RepairCase,
  place: { readonly caseId: string; readonly board: string; readonly sequence: number },
): PlayerBench => ({
  ...place,
  title,
  complaint,
  isPowered: state.isPowered,
  meterMode: state.meterMode,
  leads: state.leads,
  removedParts: Array.from(state.removedParts).toSorted(),
  fittedParts: Array.from(state.fittedParts).toSorted(),
  reading: state.reading,
  finish: state.finish,
});
