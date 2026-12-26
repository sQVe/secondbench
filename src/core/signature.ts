import { Schema } from 'effect';
import type { Effect, SchemaAST } from 'effect';

const text = Schema.String.pipe(Schema.check(Schema.isMinLength(1)));

const name = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z](?:_?[a-z\d])*$/)));

const source = Schema.Struct({
  title: text,
  url: Schema.String.pipe(Schema.check(Schema.isPattern(/^https:\/\/\S+$/))),
  paraphrase: text,
});

const orderedRange = { message: 'A case range needs its minimum at or below its maximum.' };

const voltsCase = Schema.Struct({
  state: name,
  condition: text,
  minVolts: Schema.Finite,
  maxVolts: Schema.Finite,
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (item: { readonly minVolts: number; readonly maxVolts: number }) =>
        item.minVolts <= item.maxVolts,
      orderedRange,
    ),
  ),
);

const ohmsCase = Schema.Struct({
  state: name,
  condition: text,
  minOhms: Schema.Finite,
  /** Without it, an open circuit fits too. */
  maxOhms: Schema.optionalKey(Schema.Finite),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (item: { readonly minOhms: number; readonly maxOhms?: number }) =>
        item.maxOhms === undefined || item.minOhms <= item.maxOhms,
      orderedRange,
    ),
  ),
);

const hasUniqueStates = (cases: readonly { readonly state: string }[]): boolean =>
  new Set(cases.map((item) => item.state)).size === cases.length;

const uniqueStates = Schema.makeFilter(hasUniqueStates, {
  message: 'Each case needs its own state.',
});

const hasDistinctLeads = (leads: { readonly red: string; readonly black: string }): boolean =>
  leads.red !== leads.black;

const distinctLeads = Schema.makeFilter(hasDistinctLeads, {
  message: 'The two leads need different roles.',
});

const leads = Schema.Struct({ red: name, black: name }).pipe(Schema.check(distinctLeads));

// A signature names the roles its leads touch, such as `rail`, and each board binds a role to its
// own node, so one signature serves every board with that fault class.
const shared = {
  id: name,
  faultClass: text,
  leads,
  preconditions: Schema.NonEmptyArray(text),
  competingExplanation: text,
  cueMoves: text,
  sources: Schema.NonEmptyArray(source),
};

const voltsCases = Schema.NonEmptyArray(voltsCase).pipe(Schema.check(uniqueStates));

const ohmsCases = Schema.NonEmptyArray(ohmsCase).pipe(Schema.check(uniqueStates));

const signature = Schema.Union([
  Schema.Struct({
    ...shared,
    instrument: Schema.Literal('voltmeter'),
    cases: voltsCases,
  }),
  Schema.Struct({
    ...shared,
    instrument: Schema.Literal('ohmmeter'),
    cases: ohmsCases,
  }),
]);

export type Signature = typeof signature.Type;

export const parseSignature: (
  input: unknown,
  options?: SchemaAST.ParseOptions,
) => Effect.Effect<Signature, Schema.SchemaError> = Schema.decodeUnknownEffect(signature);
