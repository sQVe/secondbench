import { Schema } from 'effect';

import { fittedCorrection } from '../core/correction.ts';
import type { Fitted } from '../core/correction.ts';

const key = 'secondbench.parts';
const version = 2;

const parts = Schema.Array(fittedCorrection);
const current = Schema.Struct({ version: Schema.Literal(version), parts });

// Version 1 could not say that a body stands on its contacts.
const { onContacts: _onContacts, ...earlier } = fittedCorrection.fields;

const previous = Schema.Struct({
  version: Schema.Literal(1),
  parts: Schema.Array(Schema.Struct(earlier)),
});

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([current, previous])),
  { onExcessProperty: 'error' },
);

const encode = Schema.encodeSync(Schema.fromJsonString(current));

/** Read what the user said about footprints on earlier boards. Return undefined if this version can't read it. */
export const recall = (storage: Storage): readonly Fitted[] | undefined => {
  const saved = storage.getItem(key);

  if (saved === null) {
    return [];
  }

  const found = decode(saved);

  return found._tag === 'Some' ? found.value.parts : undefined;
};

/** Add bodies to the saved ones. Another tab may have saved since, and an unreadable record stays as it is. */
export const remember = (
  storage: Storage,
  bodies: readonly Fitted[],
  forgotten: readonly string[],
): void => {
  const saved = recall(storage);

  if (!saved) {
    return;
  }

  const replaced = new Set([...forgotten, ...bodies.map((body) => body.package)]);
  const kept = saved.filter((body) => !replaced.has(body.package));

  storage.setItem(key, encode({ version, parts: [...kept, ...bodies] }));
};
