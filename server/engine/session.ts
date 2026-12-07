import { Effect } from 'effect';

import { circuitNodes, groundNode } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { OperatingPointFailed } from '../../src/core/simulation.ts';
import type { Solution } from '../../src/core/simulation.ts';
import { connectBridge, deckFile, EngineProtocolError } from './bridgeConnection.ts';
import type { BridgeSettings, EngineFailure } from './bridgeConnection.ts';
import { alterCommands, buildDeck, nodeVoltageVector } from './deck.ts';
import { readSolverNotes } from './solverNotes.ts';

export interface EngineSession {
  readonly engineVersion: string;
  readonly isEnded: Effect.Effect<boolean>;
  readonly solve: (
    circuit: Circuit,
  ) => Effect.Effect<Solution, EngineFailure | OperatingPointFailed>;
}

const parseEngineVersion = (output: readonly string[]): string | undefined => {
  const text = output.join('\n');
  const release = /\*\* (ngspice-\S+)/.exec(text)?.[1];
  const created = /Creation Date: (.+)/.exec(text)?.[1];

  return release === undefined || created === undefined ? undefined : `${release} (${created})`;
};

const nodeVoltage = (
  vectors: ReadonlyMap<string, Float64Array>,
  node: string,
): number | undefined => {
  if (node === groundNode) {
    return 0;
  }

  const values = vectors.get(nodeVoltageVector(node));
  const value = values?.length === 1 ? values[0] : undefined;

  return value !== undefined && Number.isFinite(value) ? value : undefined;
};

// ngspice reports success for a failed solve and then holds empty vectors, so a solve counts only
// when every node of the circuit has one finite voltage.
const readSolution = (
  circuit: Circuit,
  solveOutput: readonly string[],
  vectors: ReadonlyMap<string, Float64Array>,
) => {
  const notes = readSolverNotes(solveOutput);
  const nodeVolts = new Map<string, number>();

  for (const node of circuitNodes(circuit)) {
    const voltage = nodeVoltage(vectors, node);

    if (voltage === undefined) {
      return Effect.fail(new OperatingPointFailed({ notes }));
    }

    nodeVolts.set(node, voltage);
  }

  return Effect.succeed({ nodeVolts, notes } satisfies Solution);
};

export const startSession = Effect.fn('Engine.startSession')(function* (settings: BridgeSettings) {
  const { request, stopOnInterrupt, writeDeck, isEnded } = yield* connectBridge(settings);
  const runCommand = (command: string) => request(`command ${command}`);

  const readVersion = Effect.gen(function* () {
    const versionReply = yield* runCommand('version -s');
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    return version;
  });

  const engineVersion = yield* stopOnInterrupt(readVersion);
  let loaded: Circuit | undefined;

  const loadDeck = (circuit: Circuit) =>
    Effect.gen(function* () {
      if (loaded !== undefined) {
        loaded = undefined;
        yield* runCommand('remcirc');
      }

      yield* writeDeck(buildDeck(circuit));
      yield* runCommand(`source ${deckFile}`);
      loaded = circuit;
    });

  // An operating point in ngspice starts from the state the previous one left, so a reused deck is
  // reset before its alters. Every solve then matches a solve of a freshly loaded deck.
  const prepare = (circuit: Circuit) =>
    Effect.gen(function* () {
      const alters = loaded === undefined ? undefined : alterCommands(loaded, circuit);

      if (alters === undefined) {
        return yield* loadDeck(circuit);
      }

      yield* runCommand('reset');

      for (const command of alters) {
        yield* runCommand(command);
      }

      return undefined;
    });

  const solve: EngineSession['solve'] = (circuit) =>
    Effect.gen(function* () {
      yield* prepare(circuit);

      const solved = yield* runCommand('op');
      const reply = yield* request('vectors');

      yield* runCommand('destroy all');

      return yield* readSolution(circuit, solved.output, reply.vectors);
    }).pipe(stopOnInterrupt);

  return { engineVersion, isEnded, solve } satisfies EngineSession;
});
