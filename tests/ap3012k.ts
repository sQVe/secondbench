import { Effect } from 'effect';

import { readBoardPack, readPartModels } from '../server/bench/packs.ts';
import { boardCircuit, unpoweredBoard } from '../src/core/library.ts';
import type { BoardState, PartModel } from '../src/core/library.ts';
import { measureOhms } from '../src/core/ohmmeter.ts';
import type { Simulation } from '../src/core/simulation.ts';

const benchVolts = 3.3;

const powered = (...openParts: string[]): BoardState => ({
  supplyVolts: benchVolts,
  openParts: new Set(openParts),
});

export const ap3012kStates = {
  healthy: powered(),
  coil_open: powered('L1'),
  converter_off: powered('U5'),
  enable_pull_up_open: powered('R6'),
  lower_feedback_resistor_open: powered('R2'),
  no_input_supply: { supplyVolts: undefined, openParts: new Set() },
} as const satisfies Record<string, BoardState>;

/** Build the circuit of the published AP3012K pack. */
export const ap3012kCircuit = Effect.fnUntraced(function* (
  state: BoardState,
  models?: ReadonlyMap<string, PartModel>,
) {
  const { board, wiring } = yield* readBoardPack('ap3012k');

  return yield* boardCircuit(board, wiring, models ?? (yield* readPartModels()), state);
});

/** Build the published AP3012K pack without power, with the black lead on a net. */
const ap3012kUnpowered = Effect.fnUntraced(function* (
  openParts: readonly string[],
  blackNet: string,
  models?: ReadonlyMap<string, PartModel>,
) {
  const { board, wiring } = yield* readBoardPack('ap3012k');
  const known = models ?? (yield* readPartModels());

  return yield* unpoweredBoard(board, wiring, known, new Set(openParts), blackNet);
});

/** Read the ohmmeter between two nets of the AP3012K without power. */
export const ap3012kOhms = Effect.fnUntraced(function* (
  { solve }: Simulation['Service'],
  openParts: readonly string[],
  leads: { readonly red: string; readonly black: string },
  models?: ReadonlyMap<string, PartModel>,
) {
  const board = yield* ap3012kUnpowered(openParts, leads.black, models);
  const red = board.nodeOf(leads.red);

  // A meter on a missing net reads open, which is also what an open coil reads.
  if (red === undefined) {
    return yield* Effect.die(new Error(`The board has no net ${leads.red}.`));
  }

  return yield* measureOhms(board, red, solve);
});

export const modelValue = Effect.fnUntraced(function* (model: string, field: string) {
  const models = yield* readPartModels();

  const values: Readonly<Record<string, { readonly value: number }>> | undefined =
    models.get(model)?.values;

  const entry = values?.[field];

  if (entry === undefined) {
    return yield* Effect.die(new Error(`The model ${model} has no value ${field}.`));
  }

  return entry.value;
});
