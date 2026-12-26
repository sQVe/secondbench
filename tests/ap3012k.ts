import { Effect, FileSystem, Path, Schema } from 'effect';

import { boardSchema } from '../src/core/board.ts';
import { boardCircuit, parsePartModel, parseWiring } from '../src/core/library.ts';
import type { BoardState, PartModel } from '../src/core/library.ts';

const readJson = Effect.fnUntraced(function* (path: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem.readFileString(path);

  return JSON.parse(contents) as unknown;
});

const rootFolder = Effect.gen(function* () {
  const path = yield* Path.Path;

  return yield* path.fromFileUrl(new URL('../', import.meta.url));
});

export const readPartModels = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(yield* rootFolder, 'models');
  const files = yield* fileSystem.readDirectory(folder);

  const models = yield* Effect.forEach(files, (file) =>
    readJson(path.join(folder, file)).pipe(
      Effect.flatMap(parsePartModel),
      Effect.map((model) => [path.basename(file, '.json'), model] as const),
    ),
  );

  return new Map(models);
});

const readPack = Effect.gen(function* () {
  const path = yield* Path.Path;
  const pack = path.join(yield* rootFolder, 'boards', 'ap3012k');

  return {
    board: yield* readJson(path.join(pack, 'board.json')).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(boardSchema)),
    ),
    wiring: yield* readJson(path.join(pack, 'circuit.json')).pipe(Effect.flatMap(parseWiring)),
  };
});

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
  const { board, wiring } = yield* readPack;

  return yield* boardCircuit(board, wiring, models ?? (yield* readPartModels), state);
});
