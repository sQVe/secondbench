import { expect } from 'vitest';

// Vitest compares a tagged error from Effect by its fields only, because its message is no field of
// its own. Two errors with different messages are never equal.
const hasOtherMessage = (actual: unknown, expected: unknown): false | undefined => {
  const areErrors = actual instanceof Error && expected instanceof Error;

  if (areErrors && actual.message !== expected.message) {
    return false;
  }

  return undefined;
};

expect.addEqualityTesters([hasOtherMessage]);
