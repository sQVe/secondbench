import { Effect } from 'effect';

import { readBoardPack, readPartModels } from '../server/bench/packs.ts';
import { boardCircuit } from '../src/core/library.ts';
import type { BoardState, PartModel } from '../src/core/library.ts';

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
