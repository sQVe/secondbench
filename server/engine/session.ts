import { Data, Effect } from 'effect';

import {
  circuitNodes,
  circuitResistors,
  groundNode,
  isPositiveValue,
} from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { connectBridge, deckFile, diagnosticsOf, EngineProtocolError } from './bridgeConnection.ts';
import type { BridgeSettings, EngineFailure } from './bridgeConnection.ts';
import { formatNumber, nodeVoltageVector, resistorDevice } from './deck.ts';

export interface EngineSession {
  readonly engineVersion: string;
  readonly solveOperatingPoint: (
    nodes: readonly string[],
  ) => Effect.Effect<
    ReadonlyMap<string, number>,
    EngineFailure | OperatingPointFailed | UnknownNode
  >;
  readonly setResistance: (
    name: string,
    ohms: number,
  ) => Effect.Effect<void, EngineFailure | UnknownResistor>;
}

class OperatingPointFailed extends Data.TaggedError('OperatingPointFailed')<{
  readonly diagnostics: string;
}> {}

class UnknownNode extends Data.TaggedError('UnknownNode')<{ readonly node: string }> {}

class UnknownResistor extends Data.TaggedError('UnknownResistor')<{
  readonly name: string;
}> {}

const finiteOrUndefined = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) ? value : undefined;

const parseEngineVersion = (output: readonly string[]): string | undefined => {
  const text = output.join('\n');
  const release = /\*\* (ngspice-\S+)/.exec(text)?.[1];
  const created = /Creation Date: (.+)/.exec(text)?.[1];

  return release === undefined || created === undefined ? undefined : `${release} (${created})`;
};

export const startSession = Effect.fn('Engine.openSession')(function* (
  circuit: Circuit,
  settings: BridgeSettings,
) {
  const { request, exclusive } = yield* connectBridge(circuit, settings);
  const runCommand = (command: string) => request(`command ${command}`);
  const readVector = (name: string) => request(`vector ${name}`);

  const startEngine = Effect.gen(function* () {
    const versionReply = yield* runCommand('version -s');
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    yield* runCommand(`source ${deckFile}`);

    return version;
  });

  const engineVersion = yield* exclusive(startEngine);

  const nodes = circuitNodes(circuit);
  const resistors = circuitResistors(circuit);

  // ngspice reports success for a failed solve and then holds no vectors, so every solve reads at
  // least one node that is not ground to judge it.
  const witnessNode = [...nodes].find((node) => node !== groundNode);

  const readNodeVoltage = (node: string) =>
    node === groundNode
      ? Effect.succeed(0)
      : readVector(nodeVoltageVector(node)).pipe(
          Effect.map((reply) => finiteOrUndefined(reply.vector?.[0])),
        );

  const solveOperatingPoint: EngineSession['solveOperatingPoint'] = (requested) =>
    Effect.gen(function* () {
      const unknown = requested.find((node) => node !== groundNode && !nodes.has(node));

      if (unknown !== undefined) {
        return yield* new UnknownNode({ node: unknown });
      }

      const unique = [...new Set(requested)];
      const solve = yield* runCommand('op');
      const voltages = new Map<string, number>();

      for (const node of unique) {
        const voltage = yield* readNodeVoltage(node);

        if (voltage !== undefined) {
          voltages.set(node, voltage);
        }
      }

      const witnessVoltage =
        witnessNode === undefined || voltages.has(witnessNode)
          ? 0
          : yield* readNodeVoltage(witnessNode);

      yield* runCommand('destroy all');

      const isSolved = voltages.size === unique.length && witnessVoltage !== undefined;

      if (!isSolved) {
        return yield* new OperatingPointFailed({ diagnostics: diagnosticsOf(solve.output) });
      }

      return voltages;
    }).pipe(exclusive);

  const setResistance: EngineSession['setResistance'] = (name, ohms) =>
    Effect.gen(function* () {
      if (!resistors.has(name)) {
        return yield* new UnknownResistor({ name });
      }

      if (!isPositiveValue(ohms)) {
        return yield* Effect.die(new RangeError('A resistance must be positive and finite.'));
      }

      yield* exclusive(runCommand(`alter ${resistorDevice(name)} = ${formatNumber(ohms)}`));

      return undefined;
    });

  return { engineVersion, solveOperatingPoint, setResistance } satisfies EngineSession;
});
