import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import {
  EngineCommandFailed,
  EngineExited,
  EngineProtocolError,
  EngineTimeout,
  EngineUnavailable,
} from './bridgeConnection.ts';

it.prop(
  'round-trips each engine error with its tag and payload',
  { diagnostics: Schema.String, reason: Schema.String, status: Schema.Finite },
  ({ diagnostics, reason, status }) => {
    const cases = [
      {
        schema: EngineExited,
        error: new EngineExited({ diagnostics }),
        payload: { _tag: 'EngineExited', diagnostics },
      },
      {
        schema: EngineUnavailable,
        error: new EngineUnavailable({ reason }),
        payload: { _tag: 'EngineUnavailable', reason },
      },
      {
        schema: EngineTimeout,
        error: new EngineTimeout({ diagnostics }),
        payload: { _tag: 'EngineTimeout', diagnostics },
      },
      {
        schema: EngineProtocolError,
        error: new EngineProtocolError({ reason }),
        payload: { _tag: 'EngineProtocolError', reason },
      },
      {
        schema: EngineCommandFailed,
        error: new EngineCommandFailed({ status, diagnostics }),
        payload: { _tag: 'EngineCommandFailed', status, diagnostics },
      },
    ];

    for (const { schema, error, payload } of cases) {
      const encoded = Schema.encodeSync(schema)(error);
      const decoded = Schema.decodeSync(schema)(encoded);

      expect(encoded).toEqual(payload);
      expect(decoded).toBeInstanceOf(schema);
      expect(decoded).toMatchObject(payload);
    }
  },
);
