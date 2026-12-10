import { Effect } from 'effect';
import type { Scope } from 'effect';

import { circuitNodes, groundNode } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { OperatingPointFailed } from '../../src/core/simulation.ts';
import type { Solution } from '../../src/core/simulation.ts';
import { connectBridge, deckFile, EngineProtocolError } from './bridgeConnection.ts';
import type { BridgeServices, BridgeSettings, EngineFailure } from './bridgeConnection.ts';
import { alterCommands, buildDeck, nodeName } from './deck.ts';
import { readSolverNotes } from './solverNotes.ts';

export interface EngineSession {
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

  const values = vectors.get(nodeName(node));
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

export const startSession = Effect.fn('Simulation.startSession')(function* (
  settings: BridgeSettings,
): Effect.fn.Return<EngineSession, EngineFailure, BridgeServices | Scope.Scope> {
  const { request, stopOnInterrupt, writeDeck, isEnded } = yield* connectBridge(settings);
  const runCommand = (command: string) => request(`command ${command}`);

  const checkVersion = Effect.gen(function* () {
    const versionReply = yield* runCommand('version -s');
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    return undefined;
  });

  yield* stopOnInterrupt(checkVersion);
  let loaded: Circuit | undefined;

  const loadDeck = Effect.fn('Simulation.loadDeck')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<void, EngineFailure> {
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
  const prepare = Effect.fn('Simulation.prepare')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<void, EngineFailure> {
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

  const solve = Effect.fn('Simulation.solve')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    yield* prepare(circuit);

    const solved = yield* runCommand('op');
    const reply = yield* request('vectors');

    yield* runCommand('destroy all');

    return yield* readSolution(circuit, solved.output, reply.vectors);
  }, stopOnInterrupt);

  return { isEnded, solve };
});
