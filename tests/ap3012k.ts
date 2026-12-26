import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path, Schema } from 'effect';

import { boardSchema } from '../src/core/board.ts';
import type { Circuit } from '../src/core/circuit.ts';
import { boardCircuit, parsePartModel, parseWiring } from '../src/core/library.ts';
import type { BoardState, PartModel } from '../src/core/library.ts';

const readJson = Effect.fnUntraced(function* (path: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem.readFileString(path);

  return JSON.parse(contents) as unknown;
});

const load = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL('../', import.meta.url));
  const pack = path.join(root, 'boards', 'ap3012k');
  const files = yield* fileSystem.readDirectory(path.join(root, 'models'));

  const models = yield* Effect.forEach(files, (file) =>
    readJson(path.join(root, 'models', file)).pipe(
      Effect.flatMap(parsePartModel),
      Effect.map((model) => [path.basename(file, '.json'), model] as const),
    ),
  );

  return {
    board: yield* readJson(path.join(pack, 'board.json')).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(boardSchema)),
    ),
    wiring: yield* readJson(path.join(pack, 'circuit.json')).pipe(Effect.flatMap(parseWiring)),
    models: new Map(models),
  };
});

/** The published AP3012K pack with its wiring and every part model. */
export const ap3012k = await Effect.runPromise(load.pipe(Effect.provide(NodeServices.layer)));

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

const build = (state: BoardState, models: ReadonlyMap<string, PartModel> = ap3012k.models) =>
  Effect.runSync(boardCircuit(ap3012k.board, ap3012k.wiring, models, state));

export const ap3012kCircuit = (
  state: BoardState,
  models?: ReadonlyMap<string, PartModel>,
): Circuit => build(state, models).circuit;

/** Find the node of a net of the layout. It is the same in every state. */
export const ap3012kNode = (net: string): string => {
  const node = build(ap3012kStates.healthy).nodeOf(net);

  if (node === undefined) {
    throw new Error(`The AP3012K layout has no net ${net}.`);
  }

  return node;
};
