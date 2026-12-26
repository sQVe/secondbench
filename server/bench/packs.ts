import { Effect, FileSystem, Path, Schema } from 'effect';
import type { PlatformError } from 'effect/PlatformError';

import { boardSchema } from '../../src/core/board.ts';
import type { Board } from '../../src/core/board.ts';
import { parsePartModel, parseWiring } from '../../src/core/library.ts';
import type { PartModel, Wiring } from '../../src/core/library.ts';
import { parseRepairCase } from '../../src/core/session.ts';
import type { RepairCase } from '../../src/core/session.ts';

export type PackError = PlatformError | Schema.SchemaError;

export type PackFiles = FileSystem.FileSystem | Path.Path;

export interface BoardPack {
  readonly board: Board;
  readonly wiring: Wiring;
}

export interface CasePack extends BoardPack {
  /** The folder of the board and the file name of the case, such as `ap3012k/no-5v`. */
  readonly id: string;
  readonly folder: string;
  readonly repair: RepairCase;
}

const parseText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const readJson = Effect.fn('packs.readJson')(function* (
  ...segments: string[]
): Effect.fn.Return<unknown, PackError, PackFiles> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL('../../', import.meta.url)).pipe(Effect.orDie);
  const contents = yield* fileSystem.readFileString(path.join(root, ...segments));

  return yield* parseText(contents);
});

const listJson = Effect.fn('packs.listJson')(function* (
  ...segments: string[]
): Effect.fn.Return<readonly string[], PackError, PackFiles> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL('../../', import.meta.url)).pipe(Effect.orDie);
  const folder = path.join(root, ...segments);

  if (!(yield* fileSystem.exists(folder))) {
    return [];
  }

  const files = yield* fileSystem.readDirectory(folder);

  return files.filter((file) => file.endsWith('.json')).toSorted();
});

const nameOf = (file: string): string => file.slice(0, -'.json'.length);

export const readPartModels = Effect.fn('packs.readPartModels')(function* (): Effect.fn.Return<
  ReadonlyMap<string, PartModel>,
  PackError,
  PackFiles
> {
  const files = yield* listJson('models');

  const models = yield* Effect.forEach(files, (file) =>
    readJson('models', file).pipe(
      Effect.flatMap(parsePartModel),
      Effect.map((model) => [nameOf(file), model] as const),
    ),
  );

  return new Map(models);
});

export const readBoardPack = Effect.fn('packs.readBoardPack')(function* (
  folder: string,
): Effect.fn.Return<BoardPack, PackError, PackFiles> {
  return {
    board: yield* readJson('boards', folder, 'board.json').pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(boardSchema)),
    ),
    wiring: yield* readJson('boards', folder, 'circuit.json').pipe(Effect.flatMap(parseWiring)),
  };
});

const readCases = Effect.fn('packs.readCases')(function* (
  folder: string,
): Effect.fn.Return<readonly CasePack[], PackError, PackFiles> {
  const files = yield* listJson('boards', folder, 'cases');

  if (files.length === 0) {
    return [];
  }

  const pack = yield* readBoardPack(folder);

  return yield* Effect.forEach(files, (file) =>
    readJson('boards', folder, 'cases', file).pipe(
      Effect.flatMap(parseRepairCase),
      Effect.map((repair) => ({ ...pack, id: `${folder}/${nameOf(file)}`, folder, repair })),
    ),
  );
});

export const readAllCases = Effect.fn('packs.readAllCases')(function* (): Effect.fn.Return<
  ReadonlyMap<string, CasePack>,
  PackError,
  PackFiles
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const boards = yield* path
    .fromFileUrl(new URL('../../boards/', import.meta.url))
    .pipe(Effect.orDie);

  const folders = yield* fileSystem.readDirectory(boards);
  const cases = yield* Effect.forEach(folders, (folder) => readCases(folder));

  const named = cases.flat().map((item) => [item.id, item] as const);

  return new Map(named);
});
