import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import { OperatingPointFailed, SimulationUnavailable } from './simulation.ts';
import type { SolverNote } from './simulation.ts';

it.prop(
  'round-trips an operating point failure with its tag and solver notes',
  { node: Schema.String, text: Schema.String, includeNotes: Schema.Boolean },
  ({ node, text, includeNotes }) => {
    const notes: readonly SolverNote[] = includeNotes
      ? [
          { _tag: 'singularMatrix', node },
          { _tag: 'convergenceAid', aid: 'dynamicGmin' },
          { _tag: 'convergenceAid', aid: 'trueGmin' },
          { _tag: 'convergenceAid', aid: 'sourceStepping' },
          { _tag: 'convergenceAid', aid: 'transientOperatingPoint' },
          { _tag: 'message', text },
        ]
      : [];

    const failure = new OperatingPointFailed({ notes });
    const encoded = Schema.encodeSync(OperatingPointFailed)(failure);
    const decoded = Schema.decodeSync(OperatingPointFailed)(encoded);

    expect(encoded).toEqual({ _tag: 'OperatingPointFailed', notes });
    expect(decoded).toBeInstanceOf(OperatingPointFailed);
    expect(decoded._tag).toBe('OperatingPointFailed');
    expect(decoded.notes).toEqual(notes);
  },
);

it.prop(
  'round-trips a simulation unavailable error with its tag, diagnostics and error cause',
  { diagnostics: Schema.String, message: Schema.String },
  ({ diagnostics, message }) => {
    const cause = new TypeError(message);
    const failure = new SimulationUnavailable({ diagnostics, cause });
    const encoded = Schema.encodeSync(SimulationUnavailable)(failure);
    const decoded = Schema.decodeSync(SimulationUnavailable)(encoded);

    expect(encoded).toEqual({
      _tag: 'SimulationUnavailable',
      diagnostics,
      cause: { name: 'TypeError', message },
    });

    expect(decoded).toBeInstanceOf(SimulationUnavailable);
    expect(decoded._tag).toBe('SimulationUnavailable');
    expect(decoded.diagnostics).toBe(diagnostics);
    expect(decoded.cause).toBeInstanceOf(Error);
    expect(decoded.cause).toMatchObject({ name: 'TypeError', message });
  },
);
