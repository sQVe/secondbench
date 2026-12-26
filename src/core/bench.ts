import { Schema } from 'effect';

import { command, playerBench, refusal } from './api.ts';
import type { Action, Leads, PlayerBench, Reading } from './api.ts';

/** What the display of the meter shows. */
export type MeterDisplay =
  /** A lead is in the air, the meter has no valid reading, or no answer will come. */
  | { readonly _tag: 'blank' }
  /** The reading belongs to an earlier state of the bench, or the link is down. */
  | { readonly _tag: 'pending' }
  | { readonly _tag: 'volts'; readonly volts: number }
  | { readonly _tag: 'ohms'; readonly ohms: number | 'open' };

/** What the page knows about its bench. */
export const benchState = Schema.Struct({
  /** The bench as the server last confirmed it. */
  confirmed: playerBench,
  /** Commands without an answer yet, oldest first. */
  pending: Schema.Array(command),
  isConnected: Schema.Boolean,
  /** The server has closed the bench, so no command can reach it anymore. */
  isClosed: Schema.Boolean,
  /** Why a command changed nothing. The next action of the learner clears it. */
  problem: Schema.NullOr(Schema.Union([refusal, Schema.Literal('unavailable')])),
});

export type BenchState = typeof benchState.Type;

/** Keep the newer bench. A late answer never brings back an older one. */
export const newerBench = (current: PlayerBench, answer: PlayerBench): PlayerBench =>
  answer.sequence >= current.sequence ? answer : current;

const withoutPart = (parts: readonly string[], part: string) =>
  parts.filter((item) => item !== part);

const withPart = (parts: readonly string[], part: string) =>
  [...withoutPart(parts, part), part].toSorted();

const applyAction = (bench: PlayerBench, action: Action): PlayerBench => {
  switch (action._tag) {
    case 'switchPower':
      return { ...bench, isPowered: action.on };

    case 'setMeter':
      return { ...bench, meterMode: action.mode };

    case 'placeLead':
      return { ...bench, leads: { ...bench.leads, [action.lead]: action.pad } };

    case 'removePart':
      return {
        ...bench,
        removedParts: withPart(bench.removedParts, action.part),
        fittedParts: withoutPart(bench.fittedParts, action.part),
      };

    case 'fitPart':
      return {
        ...bench,
        removedParts: withoutPart(bench.removedParts, action.part),
        fittedParts: withPart(bench.fittedParts, action.part),
      };

    case 'finish':
      return bench;

    default:
      return action satisfies never;
  }
};

/** The bench as it will be when the server confirms every sent command. */
export const applyPending = ({ confirmed, pending }: BenchState): PlayerBench => {
  let bench = confirmed;

  for (const { action } of pending) {
    bench = { ...applyAction(bench, action), reading: null, finish: null };
  }

  return bench;
};

const displayOf = (reading: Reading | null): MeterDisplay => {
  if (reading?._tag === 'volts' && reading.volts !== null) {
    return { _tag: 'volts', volts: reading.volts };
  }

  if (reading?._tag === 'ohms' && reading.ohms !== null) {
    return { _tag: 'ohms', ohms: reading.ohms };
  }

  return { _tag: 'blank' };
};

/** Show a reading only while it belongs to the leads on the board and to the bench as it stands. */
export const meterDisplay = (state: BenchState, leads: Leads): MeterDisplay => {
  const { confirmed, pending, isConnected, isClosed } = state;

  if (leads.red === null || leads.black === null || isClosed) {
    return { _tag: 'blank' };
  }

  if (!isConnected || pending.some(({ action }) => action._tag !== 'finish')) {
    return { _tag: 'pending' };
  }

  const isPlaced = confirmed.leads.red === leads.red && confirmed.leads.black === leads.black;

  return isPlaced ? displayOf(confirmed.reading) : { _tag: 'blank' };
};
