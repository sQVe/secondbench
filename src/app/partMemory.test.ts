import { expect, it } from '@effect/vitest';

import { recall, remember } from './partMemory.ts';

const storageOf = (saved?: string): Storage => {
  const items = new Map<string, string>();

  if (saved !== undefined) {
    items.set('secondbench.parts', saved);
  }

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  } as unknown as Storage;
};

const body = {
  package: 'Lab:Part',
  fitted: true,
  kind: 'chip',
  width: 4,
  height: 3,
  opposite: false,
} as const;

it('adds, replaces and forgets bodies and keeps the others', () => {
  const storage = storageOf();
  const other = { ...body, package: 'Lab:Other' };
  const wider = { ...body, width: 9 };

  expect(recall(storage)).toEqual([]);

  remember(storage, [body], []);
  remember(storage, [other], []);
  expect(recall(storage)).toEqual([body, other]);

  remember(storage, [wider], ['Lab:Other']);
  expect(recall(storage)).toEqual([wider]);
});

it('neither reads nor replaces a record that is broken or from another version', () => {
  const record = { version: 2, parts: [body] };

  expect(recall(storageOf(JSON.stringify(record)))).toEqual([body]);

  for (const saved of [
    '{',
    JSON.stringify({ ...record, version: 3 }),
    JSON.stringify({ version: 1, parts: [{ ...body, onContacts: true }] }),
    JSON.stringify({ ...record, extra: true }),
    JSON.stringify({ version: 2, parts: [{ ...body, width: 0 }] }),
  ]) {
    const storage = storageOf(saved);

    remember(storage, [body], []);
    expect(recall(storage)).toBeUndefined();
    expect(storage.getItem('secondbench.parts')).toBe(saved);
  }
});

it('reads the previous version and saves it as the current one', () => {
  const storage = storageOf(JSON.stringify({ version: 1, parts: [body] }));
  const header = { ...body, package: 'Lab:Row', kind: 'header', onContacts: true } as const;

  expect(recall(storage)).toEqual([body]);

  remember(storage, [header], []);
  expect(recall(storage)).toEqual([body, header]);
  expect(JSON.parse(storage.getItem('secondbench.parts') ?? '')).toMatchObject({ version: 2 });
});
