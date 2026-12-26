import { Context, Schema } from 'effect';
import type { Effect } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';

/** Raise this with every change to a message, so the server can refuse an older page. */
export const apiVersion = 3;

const maximumTextLength = 64;

const shortText = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(maximumTextLength)),
);

/** Whether a text can name a case. The request cannot carry any other. */
export const isCaseId: (text: string) => boolean = Schema.is(shortText);

const leadName = Schema.Literals(['red', 'black']);

const meterMode = Schema.Literals(['volts', 'ohms']);

export type MeterMode = typeof meterMode.Type;

export const action = Schema.Union([
  Schema.TaggedStruct('switchPower', { on: Schema.Boolean }),
  /** Put a lead on a pad of the layout, or lift it with null. */
  Schema.TaggedStruct('placeLead', { lead: leadName, pad: Schema.NullOr(shortText) }),
  Schema.TaggedStruct('setMeter', { mode: meterMode }),
  Schema.TaggedStruct('removePart', { part: shortText }),
  /** Fit a new part of the same kind in an empty place. */
  Schema.TaggedStruct('fitPart', { part: shortText }),
  Schema.TaggedStruct('finish', {}),
]);

export type Action = typeof action.Type;

export const command = Schema.Struct({
  /** A repeated ID gets the first answer again and changes nothing. */
  id: shortText,
  action,
});

export type Command = typeof command.Type;

const leads = Schema.Struct({
  red: Schema.NullOr(Schema.String),
  black: Schema.NullOr(Schema.String),
});

export type Leads = typeof leads.Type;

const reading = Schema.Union([
  /** Null when a lead touches metal that nothing holds at a voltage. */
  Schema.TaggedStruct('volts', { volts: Schema.NullOr(Schema.Finite) }),
  /**
   * `open` is above the highest range, which a meter shows as `OL`. Null is no valid reading, because
   * the board is powered.
   */
  Schema.TaggedStruct('ohms', {
    ohms: Schema.NullOr(Schema.Union([Schema.Finite, Schema.Literal('open')])),
  }),
]);

export type Reading = typeof reading.Type;

const shortfall = Schema.Literals([
  /** The meter was not reading volts, so the reading says nothing about the goal. */
  'notVolts',
  'powerOff',
  'beforeRework',
  'otherContacts',
  'outsideGoal',
]);

export type Shortfall = typeof shortfall.Type;

const finishOutcome = Schema.Union([
  /** No reading proves the repair yet. Each recent reading says why it falls short. */
  Schema.TaggedStruct('needsEvidence', {
    readings: Schema.Array(Schema.Struct({ reading, leads, shortfalls: Schema.Array(shortfall) })),
  }),
  /** The readings are fine, but the board as a whole is not. */
  Schema.TaggedStruct('boardFails', {}),
  Schema.TaggedStruct('repaired', {}),
]);

export type FinishOutcome = typeof finishOutcome.Type;

/** Everything that the browser may know about a bench. It never holds the fault. */
export const playerBench = Schema.Struct({
  caseId: Schema.String,
  board: Schema.String,
  title: Schema.String,
  complaint: Schema.String,
  /** Rises with each command that changes the bench. */
  sequence: Schema.Int,
  isPowered: Schema.Boolean,
  meterMode,
  leads,
  /** Places without a part. */
  removedParts: Schema.Array(Schema.String),
  /** Places with a new part. */
  fittedParts: Schema.Array(Schema.String),
  /** Null until both leads are placed. */
  reading: Schema.NullOr(reading),
  finish: Schema.NullOr(finishOutcome),
});

export type PlayerBench = typeof playerBench.Type;

export const refusal = Schema.Literals([
  'finished',
  'noSuchPad',
  'notReworkable',
  'partMissing',
  'partPresent',
  'powerOn',
  'tooManyCommands',
]);

export type Refusal = typeof refusal.Type;

export class CommandRefused extends Schema.TaggedError<
  CommandRefused,
  { readonly brand: unique symbol }
>()('CommandRefused', { reason: refusal }) {}

export class ApiOutdated extends Schema.TaggedError<
  ApiOutdated,
  { readonly brand: unique symbol }
>()('ApiOutdated', {}) {}

export class CaseMissing extends Schema.TaggedError<
  CaseMissing,
  { readonly brand: unique symbol }
>()('CaseMissing', {}) {}

/** The server no longer has the session, after a restart or a long pause. The case starts again. */
export class SessionMissing extends Schema.TaggedError<
  SessionMissing,
  { readonly brand: unique symbol }
>()('SessionMissing', {}) {}

/** The server could not work out an answer. It keeps the reason to itself and changes nothing. */
export class BenchUnavailable extends Schema.TaggedError<
  BenchUnavailable,
  { readonly brand: unique symbol }
>()('BenchUnavailable', {}) {}

export class BenchesFull extends Schema.TaggedError<
  BenchesFull,
  { readonly brand: unique symbol }
>()('BenchesFull', {}) {}

const openedBench = Schema.Struct({ session: shortText, bench: playerBench });

export type OpenedBench = typeof openedBench.Type;

/** A repair to choose. The complaint is all that anyone may know before the work starts. */
export const caseEntry = Schema.Struct({
  caseId: Schema.String,
  title: Schema.String,
  complaint: Schema.String,
});

export type CaseEntry = typeof caseEntry.Type;

const sendError = Schema.Union([CommandRefused, SessionMissing, BenchUnavailable]);

export class BenchRpcs extends RpcGroup.make(
  Rpc.make('listCases', {
    payload: { api: Schema.Int },
    success: Schema.Array(caseEntry),
    error: ApiOutdated,
  }),
  Rpc.make('openCase', {
    /** A repeated opening ID gets the bench that it opened, so a lost answer leaves no extra bench. */
    payload: { api: Schema.Int, caseId: shortText, opening: shortText },
    success: openedBench,
    error: Schema.Union([ApiOutdated, CaseMissing, BenchesFull]),
  }),
  Rpc.make('resume', {
    payload: { api: Schema.Int, session: shortText },
    success: playerBench,
    error: Schema.Union([ApiOutdated, SessionMissing]),
  }),
  Rpc.make('send', {
    payload: { session: shortText, command },
    success: playerBench,
    error: sendError,
  }),
) {}

// The server, the command line and the tests use a bench in the same process. The browser reaches
// the same interface over RPC.
export class Bench extends Context.Service<
  Bench,
  {
    readonly listCases: Effect.Effect<readonly CaseEntry[], ApiOutdated>;
    readonly openCase: (
      caseId: string,
      opening?: string,
    ) => Effect.Effect<OpenedBench, ApiOutdated | CaseMissing | BenchesFull>;
    readonly resume: (session: string) => Effect.Effect<PlayerBench, ApiOutdated | SessionMissing>;
    readonly send: (
      session: string,
      command: Command,
    ) => Effect.Effect<PlayerBench, typeof sendError.Type>;
  }
>()('secondbench/core/api/Bench') {}
