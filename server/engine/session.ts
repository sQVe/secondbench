import { Effect } from 'effect';
import type { Scope } from 'effect';

import { circuitNodes, groundNode } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { OperatingPointFailed } from '../../src/core/simulation.ts';
import type { Solution } from '../../src/core/simulation.ts';
import { connectBridge, deckFile, EngineProtocolError } from './bridgeConnection.ts';
import type {
  BridgeServices,
  BridgeSettings,
  EngineFailure,
  NonEmptyLines,
  Reply,
} from './bridgeConnection.ts';
import { alterCommands, buildDeck, nodeName } from './deck.ts';
import { readSolverNotes } from './solverNotes.ts';

export interface EngineSession {
  readonly isEnded: Effect.Effect<boolean>;
  readonly solve: (
    circuit: Circuit,
  ) => Effect.Effect<Solution, EngineFailure | OperatingPointFailed>;
}

interface NodeVectorEntry {
  readonly node: string;
  readonly vectorName: string;
}

interface LoadedDeck {
  readonly circuit: Circuit;
  readonly nodeEntries: readonly NodeVectorEntry[];
}

const command = (text: string): string => `command ${text}`;

const parseEngineVersion = (output: readonly string[]): string | undefined => {
  const text = output.join('\n');
  const release = /\*\* (ngspice-\S+)/.exec(text)?.[1];
  const created = /Creation Date: (.+)/.exec(text)?.[1];

  return release === undefined || created === undefined ? undefined : `${release} (${created})`;
};

const buildNodeEntries = (circuit: Circuit): readonly NodeVectorEntry[] => {
  const entries: NodeVectorEntry[] = [];

  for (const node of circuitNodes(circuit)) {
    entries.push({ node, vectorName: nodeName(node) });
  }

  return entries;
};

const vectorVoltage = (
  vectors: ReadonlyMap<string, Float64Array>,
  entry: NodeVectorEntry,
): number | undefined => {
  if (entry.node === groundNode) {
    return 0;
  }

  const values = vectors.get(entry.vectorName);
  const value = values?.length === 1 ? values[0] : undefined;

  return value !== undefined && Number.isFinite(value) ? value : undefined;
};

// ngspice reports success for a failed solve and then holds empty vectors, so a solve counts only
// when every node of the circuit has one finite voltage.
const readSolution = (
  nodeEntries: readonly NodeVectorEntry[],
  solveOutput: readonly string[],
  vectors: ReadonlyMap<string, Float64Array>,
) => {
  const notes = readSolverNotes(solveOutput);
  const nodeVolts = new Map<string, number>();

  for (const entry of nodeEntries) {
    const voltage = vectorVoltage(vectors, entry);

    if (voltage === undefined) {
      return Effect.fail(new OperatingPointFailed({ notes }));
    }

    nodeVolts.set(entry.node, voltage);
  }

  return Effect.succeed({ nodeVolts, notes } satisfies Solution);
};

export const startSession = Effect.fn('Simulation.startSession')(function* (
  settings: BridgeSettings,
): Effect.fn.Return<EngineSession, EngineFailure, BridgeServices | Scope.Scope> {
  const { request, requestBatch, stopOnInterrupt, writeDeck, isEnded } =
    yield* connectBridge(settings);

  const checkVersion = Effect.gen(function* () {
    const versionReply = yield* request(command('version -s'));
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    return undefined;
  });

  yield* stopOnInterrupt(checkVersion);

  let loaded: LoadedDeck | undefined;

  const runSolveBatch = Effect.fn('Simulation.runSolveBatch')(function* (
    setupCommands: NonEmptyLines,
  ): Effect.fn.Return<{ readonly solved: Reply; readonly vectors: Reply }, EngineFailure> {
    const commands: NonEmptyLines = [
      ...setupCommands,
      command('op'),
      'vectors',
      command('destroy all'),
    ];

    const replies = yield* requestBatch(commands);
    const solved = replies[setupCommands.length];
    const vectors = replies[setupCommands.length + 1];

    if (solved === undefined || vectors === undefined) {
      return yield* Effect.die(new Error('Bridge solve batch returned fewer replies than sent.'));
    }

    return { solved, vectors };
  });

  const solveFreshDeck = Effect.fn('Simulation.solveFreshDeck')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const hadLoaded = loaded !== undefined;

    loaded = undefined;
    yield* writeDeck(buildDeck(circuit));

    const sourceCommand = command(`source ${deckFile}`);

    const setupCommands: NonEmptyLines = hadLoaded
      ? [command('remcirc'), sourceCommand]
      : [sourceCommand];

    const { solved, vectors } = yield* runSolveBatch(setupCommands);
    const nodeEntries = buildNodeEntries(circuit);

    loaded = { circuit, nodeEntries };

    return yield* readSolution(nodeEntries, solved.output, vectors.vectors);
  });

  // An operating point in ngspice starts from the state the previous one left, so a reused deck is
  // reset before its alters. Every solve then matches a solve of a freshly loaded deck.
  const solveWarmDeck = Effect.fn('Simulation.solveWarmDeck')(function* (
    alters: readonly string[],
    nodeEntries: readonly NodeVectorEntry[],
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const setupCommands: NonEmptyLines = [command('reset'), ...alters.map(command)];
    const { solved, vectors } = yield* runSolveBatch(setupCommands);

    return yield* readSolution(nodeEntries, solved.output, vectors.vectors);
  });

  const solve = Effect.fn('Simulation.solve')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const current = loaded;
    const alters = current === undefined ? undefined : alterCommands(current.circuit, circuit);

    if (current === undefined || alters === undefined) {
      return yield* solveFreshDeck(circuit);
    }

    return yield* solveWarmDeck(alters, current.nodeEntries);
  }, stopOnInterrupt);

  return { isEnded, solve };
});
