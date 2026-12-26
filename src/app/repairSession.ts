import { Effect } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import type { KeyValueStoreError } from 'effect/persistence/KeyValueStore';

import { Bench, CaseMissing, isCaseId } from '../core/api.ts';
import type { ApiOutdated, BenchesFull, OpenedBench } from '../core/api.ts';

const keyOf = (caseId: string) => `secondbench.session.${caseId}`;

/** Go on with the bench that this tab had open for the case, or open a new one. A bench that
 * cannot be opened leaves the old one in place. */
export const openRepair: (
  caseId: string,
  isNew?: boolean,
) => Effect.Effect<
  OpenedBench,
  ApiOutdated | BenchesFull | CaseMissing | KeyValueStoreError,
  Bench | KeyValueStore.KeyValueStore
> = Effect.fn('openRepair')(function* (caseId: string, isNew = false) {
  if (!isCaseId(caseId)) {
    return yield* new CaseMissing();
  }

  const bench = yield* Bench;
  const store = yield* KeyValueStore.KeyValueStore;
  const key = keyOf(caseId);

  const openNew = Effect.gen(function* () {
    const opened = yield* bench.openCase(caseId);

    yield* store.set(key, opened.session);

    return opened;
  });

  const known = yield* store.get(key);

  if (known === undefined || isNew) {
    return yield* openNew;
  }

  return yield* bench.resume(known).pipe(
    Effect.map((resumed) => ({ session: known, bench: resumed })),
    Effect.catchTag('SessionMissing', () => openNew),
  );
});
