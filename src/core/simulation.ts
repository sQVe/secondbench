import { Context, Data } from 'effect';
import type { Effect } from 'effect';

import type { Circuit } from './circuit.ts';

export type ConvergenceAid =
  | 'dynamicGmin'
  | 'trueGmin'
  | 'sourceStepping'
  | 'transientOperatingPoint';

export type SolverNote =
  | { readonly _tag: 'singularMatrix'; readonly node: string }
  | { readonly _tag: 'convergenceAid'; readonly aid: ConvergenceAid }
  | { readonly _tag: 'message'; readonly text: string };

export interface Solution {
  readonly nodeVolts: ReadonlyMap<string, number>;
  readonly notes: readonly SolverNote[];
}

export type UnavailableReason = 'startFailed' | 'exited' | 'timeout' | 'protocol' | 'commandFailed';

export type SimulationFailure = OperatingPointFailed | SimulationUnavailable;

export class OperatingPointFailed extends Data.TaggedError('OperatingPointFailed')<{
  readonly notes: readonly SolverNote[];
}> {}

export class SimulationUnavailable extends Data.TaggedError('SimulationUnavailable')<{
  readonly reason: UnavailableReason;
  readonly diagnostics: string;
}> {}

// A solve depends only on the circuit it is given, never on earlier solves, so a failed simulation
// needs no recovery: the next solve of the same circuit gives the same answer.
export class Simulation extends Context.Service<
  Simulation,
  {
    readonly solve: (circuit: Circuit) => Effect.Effect<Solution, SimulationFailure>;
  }
>()('secondbench/Simulation') {}
