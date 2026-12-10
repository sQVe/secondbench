import { Context, Schema } from 'effect';
import type { Effect } from 'effect';

import type { Circuit } from './circuit.ts';

export interface Solution {
  readonly nodeVolts: ReadonlyMap<string, number>;
  readonly notes: readonly SolverNote[];
}

export type SimulationFailure = OperatingPointFailed | SimulationUnavailable;

const convergenceAid = Schema.Literals([
  'dynamicGmin',
  'trueGmin',
  'sourceStepping',
  'transientOperatingPoint',
]);

const solverNote = Schema.Union([
  Schema.TaggedStruct('singularMatrix', { node: Schema.String }),
  Schema.TaggedStruct('convergenceAid', { aid: convergenceAid }),
  Schema.TaggedStruct('message', { text: Schema.String }),
]);

export type ConvergenceAid = typeof convergenceAid.Type;

export type SolverNote = typeof solverNote.Type;

export class OperatingPointFailed extends Schema.TaggedError<
  OperatingPointFailed,
  { readonly brand: unique symbol }
>()('OperatingPointFailed', { notes: Schema.Array(solverNote) }) {}

export class SimulationUnavailable extends Schema.TaggedError<
  SimulationUnavailable,
  { readonly brand: unique symbol }
>()('SimulationUnavailable', { cause: Schema.Defect(), diagnostics: Schema.String }) {}

// A solve depends only on the circuit it is given, never on earlier solves, so a failed simulation
// needs no recovery: the next solve of the same circuit gives the same answer.
export class Simulation extends Context.Service<
  Simulation,
  {
    readonly solve: (circuit: Circuit) => Effect.Effect<Solution, SimulationFailure>;
  }
>()('secondbench/core/simulation/Simulation') {}
