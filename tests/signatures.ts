import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path } from 'effect';

import type { BoardCircuit } from '../src/core/library.ts';
import { parseSignature } from '../src/core/signature.ts';
import { ap3012kCircuit, ap3012kStates } from './ap3012k.ts';
import { buckStageCircuit, buckStageValues, healthyState } from './buckStage.ts';
import type { BuckStageState } from './buckStage.ts';

interface Leads {
  readonly red: string;
  readonly black: string;
}

interface Binding {
  /** The net of each lead role. */
  readonly nets: Readonly<Record<string, string>>;
  readonly circuits: Readonly<
    Record<string, ReturnType<typeof ap3012kCircuit> | Effect.Effect<BoardCircuit>>
  >;
}

const buckCircuit = (state: BuckStageState): Effect.Effect<BoardCircuit> =>
  Effect.sync(() => ({ circuit: buckStageCircuit(state), nodeOf: (net) => net }));

const ap3012kCircuits = {
  healthy: ap3012kCircuit(ap3012kStates.healthy),
  coil_open: ap3012kCircuit(ap3012kStates.coil_open),
  converter_off: ap3012kCircuit(ap3012kStates.converter_off),
  enable_pull_up_open: ap3012kCircuit(ap3012kStates.enable_pull_up_open),
  lower_feedback_resistor_open: ap3012kCircuit(ap3012kStates.lower_feedback_resistor_open),
  no_input_supply: ap3012kCircuit(ap3012kStates.no_input_supply),
};

// Each signature names roles and states; a binding maps them onto the circuit of a fixture or board.
export const bindings: Readonly<Record<string, Binding>> = {
  buck_rail_voltmeter: {
    nets: { rail: 'rail_sense', ground: 'ground' },
    circuits: {
      healthy: buckCircuit(healthyState),
      shorted_load: buckCircuit({
        ...healthyState,
        loadOhms: buckStageValues.shortedLoadOhms.value,
      }),
      soft_short: buckCircuit({ ...healthyState, loadOhms: buckStageValues.softShortOhms.value }),
      no_input_supply: buckCircuit({ ...healthyState, supplyVolts: undefined }),
    },
  },
  boost_coil_voltmeter: {
    nets: { switch_side: 'Net-(D2-A)', ground: 'GND' },
    circuits: ap3012kCircuits,
  },
  boost_output_voltmeter: {
    nets: { output: '5V', ground: 'GND' },
    circuits: ap3012kCircuits,
  },
  boost_enable_voltmeter: {
    nets: { enable: '~{SHDN}', ground: 'GND' },
    circuits: ap3012kCircuits,
  },
  boost_feedback_voltmeter: {
    nets: { feedback: 'Net-(U5-FB)', ground: 'GND' },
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

export const leadsOf = (id: string, leads: Leads, nodeOf: BoardCircuit['nodeOf']): Leads => {
  const { nets } = bound(bindings, id);
  const node = (role: string) => nodeOf(bound(nets, role)) ?? `no node for ${role}`;

  return { red: node(leads.red), black: node(leads.black) };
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
