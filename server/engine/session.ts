import { Effect } from 'effect';
import type { Scope } from 'effect';

import { circuitNodes, groundNode } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { OperatingPointFailed } from '../../src/core/simulation.ts';
import type { Solution } from '../../src/core/simulation.ts';
import { connectBridge, deckFile, EngineProtocolError } from './bridgeConnection.ts';
import type { BridgeServices, BridgeSettings, EngineFailure, Reply } from './bridgeConnection.ts';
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

const opReplyOffsetFromEnd = 3;
const vectorsReplyOffsetFromEnd = 2;

const extractSolveReplies = (
  replies: readonly Reply[],
): { readonly solved: Reply; readonly vectors: Reply } => {
  const solved = replies[replies.length - opReplyOffsetFromEnd];
  const vectors = replies[replies.length - vectorsReplyOffsetFromEnd];

  if (solved === undefined || vectors === undefined) {
    throw new Error('Bridge solve batch returned fewer replies than requested.');
  }

  return { solved, vectors };
};

export const startSession = Effect.fn('Simulation.startSession')(function* (
  settings: BridgeSettings,
): Effect.fn.Return<EngineSession, EngineFailure, BridgeServices | Scope.Scope> {
  const { request, requestBatch, stopOnInterrupt, writeDeck, isEnded } =
    yield* connectBridge(settings);

  const checkVersion = Effect.gen(function* () {
    const versionReply = yield* request('command version -s');
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    return undefined;
  });

  yield* stopOnInterrupt(checkVersion);

  let loaded: Circuit | undefined;
  let loadedNodes: readonly NodeVectorEntry[] = [];

  const solveFreshDeck = Effect.fn('Simulation.solveFreshDeck')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const hadLoaded = loaded !== undefined;

    loaded = undefined;
    loadedNodes = [];
    yield* writeDeck(buildDeck(circuit));

    const commands: string[] = [];

    if (hadLoaded) {
      commands.push('command remcirc');
    }

    commands.push(`command source ${deckFile}`, 'command op', 'vectors', 'command destroy all');

    const replies = yield* requestBatch(commands);
    const nodeEntries = buildNodeEntries(circuit);

    loaded = circuit;
    loadedNodes = nodeEntries;

    const { solved, vectors } = extractSolveReplies(replies);

    return yield* readSolution(nodeEntries, solved.output, vectors.vectors);
  });

  // An operating point in ngspice starts from the state the previous one left, so a reused deck is
  // reset before its alters. Every solve then matches a solve of a freshly loaded deck.
  const solveWarmDeck = Effect.fn('Simulation.solveWarmDeck')(function* (
    alters: readonly string[],
    nodeEntries: readonly NodeVectorEntry[],
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const commands: string[] = ['command reset'];

    for (const alter of alters) {
      commands.push(`command ${alter}`);
    }

    commands.push('command op', 'vectors', 'command destroy all');

    const replies = yield* requestBatch(commands);
    const { solved, vectors } = extractSolveReplies(replies);

    return yield* readSolution(nodeEntries, solved.output, vectors.vectors);
  });

  const solve = Effect.fn('Simulation.solve')(function* (
    circuit: Circuit,
  ): Effect.fn.Return<Solution, EngineFailure | OperatingPointFailed> {
    const alters = loaded === undefined ? undefined : alterCommands(loaded, circuit);

    if (alters === undefined) {
      return yield* solveFreshDeck(circuit);
    }

    return yield* solveWarmDeck(alters, loadedNodes);
  }, stopOnInterrupt);

  return { isEnded, solve };
});
