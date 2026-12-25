import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Config, Effect } from 'effect';
import type { Scope } from 'effect';

interface StateFile {
  readonly name: string;
  readonly version: number;
  /** SQL that creates the tables unless they exist. */
  readonly tables: string;
}

const open = (folder: string, { name, version, tables }: StateFile) => {
  const database = new DatabaseSync(join(folder, name), { timeout: 5000 });
  const saved = database.prepare('PRAGMA user_version').get()?.['user_version'];

  if (saved !== 0 && saved !== version) {
    database.close();
    throw new Error(`${folder}/${name} has version ${String(saved)}. Update secondbench.`);
  }

  database.exec(`${tables}; PRAGMA user_version = ${version};`);

  return database;
};

/** The folder for what this server remembers. Only its owner can read it. */
export const stateFolder: Effect.Effect<string, Config.ConfigError> = Config.String(
  'XDG_STATE_HOME',
).pipe(
  Config.withDefault(join(homedir(), '.local/state')),
  Effect.map((state) => {
    const folder = join(state, 'secondbench');

    mkdirSync(folder, { recursive: true, mode: 0o700 });

    return folder;
  }),
);

/** Open a small database in the state folder until the scope closes. */
export const openStateFile = Effect.fn('openStateFile')(function* (
  file: StateFile,
): Effect.fn.Return<DatabaseSync, Config.ConfigError, Scope.Scope> {
  const folder = yield* stateFolder;

  return yield* Effect.acquireRelease(
    Effect.sync(() => open(folder, file)),
    (opened) =>
      Effect.sync(() => {
        opened.close();
      }),
  );
});
