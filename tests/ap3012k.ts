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

  const values: Readonly<Record<string, { readonly value: number }>> =
    models.get(model)?.values ?? {};

  return values[field]?.value ?? Number.NaN;
});
