import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path } from 'effect';

import type { Circuit } from '../src/core/circuit.ts';
import { parseSignature } from '../src/core/signature.ts';
import { ap3012kCircuit, ap3012kNode, ap3012kStates } from './ap3012k.ts';
import { buckStageCircuit, buckStageValues, healthyState } from './buckStage.ts';

interface Binding {
  readonly nodes: Readonly<Record<string, string>>;
  readonly circuits: Readonly<Record<string, Circuit>>;
}

const ap3012kCircuits = {
  healthy: ap3012kCircuit(ap3012kStates.healthy),
  coil_open: ap3012kCircuit(ap3012kStates.coil_open),
  converter_off: ap3012kCircuit(ap3012kStates.converter_off),
  no_input_supply: ap3012kCircuit(ap3012kStates.no_input_supply),
};

// Each signature names roles and states; a binding maps them onto the circuit of a fixture or board.
export const bindings: Readonly<Record<string, Binding>> = {
  buck_rail_voltmeter: {
    nodes: { rail: 'rail_sense', ground: 'ground' },
    circuits: {
      healthy: buckStageCircuit(healthyState),
      shorted_load: buckStageCircuit({
        ...healthyState,
        loadOhms: buckStageValues.shortedLoadOhms.value,
      }),
      soft_short: buckStageCircuit({
        ...healthyState,
        loadOhms: buckStageValues.softShortOhms.value,
      }),
      no_input_supply: buckStageCircuit({ ...healthyState, supplyVolts: undefined }),
    },
  },
  boost_coil_voltmeter: {
    nodes: { switch_side: ap3012kNode('Net-(D2-A)'), ground: ap3012kNode('GND') },
    circuits: ap3012kCircuits,
  },
  boost_output_voltmeter: {
    nodes: { output: ap3012kNode('5V'), ground: ap3012kNode('GND') },
    circuits: ap3012kCircuits,
  },
};

export const bound = <A>(record: Readonly<Record<string, A>>, key: string): A => {
  const value = record[key];

  if (value === undefined) {
    throw new Error(`Nothing binds ${key} to a circuit.`);
  }

  return value;
};

const readSignatures = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* path.fromFileUrl(new URL('../signatures/', import.meta.url));
  const entries = yield* fileSystem.readDirectory(folder);
  const files = entries.filter((file) => file.endsWith('.json'));

  return yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const contents = yield* fileSystem.readFileString(path.join(folder, file));
      const input: unknown = JSON.parse(contents);

      const signature = yield* parseSignature(input).pipe(
        Effect.catch((error) => Effect.die(new Error(`${file}: ${error.message}`))),
      );

      return { file, signature };
    }),
  );
});

// Vitest needs the shipped cases during collection to give each case its own test.
export const signatures = await Effect.runPromise(
  readSignatures.pipe(Effect.provide(NodeServices.layer)),
);
