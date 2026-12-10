import { Clock, Effect, FileSystem, Path } from 'effect';
import type { Scope } from 'effect';

import type { BridgeServices } from '../../server/engine/bridgeConnection.ts';
import { readBridgeFrames } from '../../server/engine/bridgeFrame.ts';
import { alterCommands, buildDeck, nodeName } from '../../server/engine/deck.ts';
import { readSolverNotes } from '../../server/engine/solverNotes.ts';
import { createSecondbenchServer } from '../../server/server.ts';
import { circuitNodes, parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { parseSignature } from '../../src/core/signature.ts';
import { buckStageCircuit, healthyState } from '../buckStage.ts';
import { buildSimulation, solveOnce } from '../simulation.ts';
import { nanosecondsToMilliseconds, summarizeDurations } from './stats.ts';
import type { BenchmarkResult } from './stats.ts';
import {
  encodeVectorsReplyBytes,
  syntheticBoardCircuit,
  syntheticBoardInput,
} from './syntheticBoards.ts';

export type BenchmarkServices = BridgeServices;

interface SampleBudget {
  readonly warmup: number;
  readonly samples: number;
}

export interface BenchmarkCase {
  readonly suite: string;
  readonly name: string;
  readonly budget: SampleBudget;
  readonly setup: Effect.Effect<
    (iteration: number) => Effect.Effect<unknown, unknown, BenchmarkServices>,
    unknown,
    BenchmarkServices | Scope.Scope
  >;
}

const budgets = {
  micro: { warmup: 50, samples: 400 },
  fast: { warmup: 30, samples: 200 },
  medium: { warmup: 20, samples: 100 },
  moderate: { warmup: 15, samples: 80 },
  heavy: { warmup: 10, samples: 40 },
  largeParse: { warmup: 5, samples: 20 },
  fullParse: { warmup: 3, samples: 12 },
  engineWarmFast: { warmup: 20, samples: 100 },
  engineWarmMedium: { warmup: 5, samples: 30 },
  engineWarmLarge: { warmup: 3, samples: 15 },
  engineWarmFull: { warmup: 2, samples: 10 },
  engineColdSmall: { warmup: 2, samples: 15 },
  engineColdLarge: { warmup: 1, samples: 8 },
} as const satisfies Record<string, SampleBudget>;

const syncBenchmark = (
  suite: string,
  name: string,
  budget: SampleBudget,
  operation: (iteration: number) => unknown,
): BenchmarkCase => ({
  suite,
  name,
  budget,
  setup: Effect.succeed((iteration) => Effect.sync(() => operation(iteration))),
});

const changedLoadOhms = 3.4;

const mediumBoardSpec = { railCount: 5, passivePairsPerRail: 30 } as const;
const largeBoardSpec = { railCount: 10, passivePairsPerRail: 50 } as const;
const fullBoardSpec = { railCount: 20, passivePairsPerRail: 70 } as const;

const buckHealthy = buckStageCircuit(healthyState);
const buckChangedLoad = buckStageCircuit({ ...healthyState, loadOhms: changedLoadOhms });
const buckNoSupply = buckStageCircuit({ ...healthyState, supplyVolts: undefined });

const buckHealthyInput = {
  title: buckHealthy.title,
  elements: buckHealthy.elements,
};

const mediumBoardInput = syntheticBoardInput(mediumBoardSpec);
const largeBoardInput = syntheticBoardInput(largeBoardSpec);
const fullBoardInput = syntheticBoardInput(fullBoardSpec);

const mediumBoardA = syntheticBoardCircuit(mediumBoardSpec);

const mediumBoardB = syntheticBoardCircuit({
  ...mediumBoardSpec,
  primaryLoadOhms: changedLoadOhms,
});

const largeBoardA = syntheticBoardCircuit(largeBoardSpec);

const largeBoardB = syntheticBoardCircuit({
  ...largeBoardSpec,
  primaryLoadOhms: changedLoadOhms,
});

const fullBoardA = syntheticBoardCircuit(fullBoardSpec);

const fullBoardB = syntheticBoardCircuit({
  ...fullBoardSpec,
  primaryLoadOhms: changedLoadOhms,
});

const largeBoardVectorNames = [...circuitNodes(largeBoardA)].map(nodeName);
const fullBoardVectorNames = [...circuitNodes(fullBoardA)].map(nodeName);

const largeBoardReplyBytes = encodeVectorsReplyBytes(largeBoardVectorNames);
const fullBoardReplyBytes = encodeVectorsReplyBytes(fullBoardVectorNames);

const sampleSolverOutput: readonly string[] = [
  'stdout Doing analysis at TEMP = 27.000000 and TNOM = 27.000000',
  'stdout Using SPARSE 1.3 as Direct Linear Solver',
  'stderr Warning: singular matrix:  check node n_floating',
  'stderr Note: Starting dynamic gmin stepping',
  'stderr Warning: Dynamic gmin stepping failed',
  'stderr Note: Starting true gmin stepping',
  'stderr Warning: True gmin stepping failed',
  'stderr Note: Starting source stepping',
  'stderr Warning: source stepping failed',
  'stderr Note: Transient op started',
  'stderr Note: Transient op finished successfully',
  'stdout No. of Data Rows : 1',
];

const coreSuite = (): readonly BenchmarkCase[] => [
  {
    suite: 'core',
    name: 'parseCircuit (8 elements)',
    budget: budgets.fast,
    setup: Effect.succeed(() => parseCircuit(buckHealthyInput)),
  },
  {
    suite: 'core',
    name: 'parseCircuit (322 elements)',
    budget: budgets.heavy,
    setup: Effect.succeed(() => parseCircuit(mediumBoardInput)),
  },
  {
    suite: 'core',
    name: 'parseCircuit (1042 elements)',
    budget: budgets.largeParse,
    setup: Effect.succeed(() => parseCircuit(largeBoardInput)),
  },
  {
    suite: 'core',
    name: 'parseCircuit (2882 elements)',
    budget: budgets.fullParse,
    setup: Effect.succeed(() => parseCircuit(fullBoardInput)),
  },
  syncBenchmark('core', 'circuitNodes (2882 elements)', budgets.fast, () =>
    circuitNodes(fullBoardA),
  ),
  {
    suite: 'core',
    name: 'parseSignature (buck-rail-voltmeter)',
    budget: budgets.fast,
    setup: Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const filePath = yield* path.fromFileUrl(
        new URL('../../signatures/buck-rail-voltmeter.json', import.meta.url),
      );

      const contents = yield* fileSystem.readFileString(filePath);
      const parsed: unknown = JSON.parse(contents);

      return () => parseSignature(parsed);
    }),
  },
];

const deckSuite = (): readonly BenchmarkCase[] => [
  syncBenchmark('deck', 'buildDeck (8 elements)', budgets.micro, () => buildDeck(buckHealthy)),
  syncBenchmark('deck', 'buildDeck (1042 elements)', budgets.medium, () => buildDeck(largeBoardA)),
  syncBenchmark('deck', 'buildDeck (2882 elements)', budgets.heavy, () => buildDeck(fullBoardA)),
  syncBenchmark('deck', 'alterCommands (1042 elements, 1 change)', budgets.medium, () =>
    alterCommands(largeBoardA, largeBoardB),
  ),
  syncBenchmark('deck', 'alterCommands (2882 elements, 1 change)', budgets.moderate, () =>
    alterCommands(fullBoardA, fullBoardB),
  ),
  syncBenchmark('deck', 'readBridgeFrames (532 vectors)', budgets.medium, () =>
    readBridgeFrames(largeBoardReplyBytes),
  ),
  syncBenchmark('deck', 'readBridgeFrames (1462 vectors)', budgets.moderate, () =>
    readBridgeFrames(fullBoardReplyBytes),
  ),
  syncBenchmark('deck', 'readSolverNotes (12 lines)', budgets.micro, () =>
    readSolverNotes(sampleSolverOutput),
  ),
];

const warmAlternatingEngineCase = (
  name: string,
  firstCircuit: Circuit,
  secondCircuit: Circuit,
  budget: SampleBudget,
): BenchmarkCase => ({
  suite: 'engine',
  name,
  budget,
  setup: Effect.gen(function* () {
    const simulation = yield* buildSimulation();

    yield* simulation.solve(firstCircuit);

    return (iteration: number) => {
      const circuit = iteration % 2 === 0 ? secondCircuit : firstCircuit;

      return simulation.solve(circuit);
    };
  }),
});

const engineSuite = (): readonly BenchmarkCase[] => [
  {
    suite: 'engine',
    name: 'cold solve (8 elements)',
    budget: budgets.engineColdSmall,
    setup: Effect.succeed(() => Effect.scoped(solveOnce(buckHealthy))),
  },
  warmAlternatingEngineCase(
    'warm solve unchanged (8 elements)',
    buckHealthy,
    buckHealthy,
    budgets.engineWarmFast,
  ),
  warmAlternatingEngineCase(
    'warm solve alter (8 elements)',
    buckHealthy,
    buckChangedLoad,
    budgets.engineWarmFast,
  ),
  warmAlternatingEngineCase(
    'warm solve topology reload (8 elements)',
    buckHealthy,
    buckNoSupply,
    budgets.engineWarmMedium,
  ),
  warmAlternatingEngineCase(
    'warm solve alter (322 elements)',
    mediumBoardA,
    mediumBoardB,
    budgets.engineWarmMedium,
  ),
  warmAlternatingEngineCase(
    'warm solve alter (1042 elements)',
    largeBoardA,
    largeBoardB,
    budgets.engineWarmLarge,
  ),
  {
    suite: 'engine',
    name: 'cold solve (1042 elements)',
    budget: budgets.engineColdLarge,
    setup: Effect.succeed(() => Effect.scoped(solveOnce(largeBoardA))),
  },
  warmAlternatingEngineCase(
    'warm solve alter (2882 elements)',
    fullBoardA,
    fullBoardB,
    budgets.engineWarmFull,
  ),
];

const listenLocalServer = (): Promise<ReturnType<typeof createSecondbenchServer>> =>
  new Promise((resolve, reject) => {
    const instance = createSecondbenchServer();

    instance.once('error', reject);

    instance.listen(0, '127.0.0.1', () => {
      resolve(instance);
    });
  });

const closeLocalServer = (instance: ReturnType<typeof createSecondbenchServer>): Promise<void> =>
  new Promise((resolve) => {
    instance.close(() => {
      resolve();
    });
  });

const fetchHealth = async (url: string): Promise<void> => {
  const response = await fetch(url);
  const body = await response.text();

  if (!response.ok || body !== 'ok') {
    throw new Error(`Unexpected /health response: ${response.status} ${body}`);
  }
};

const serverSuite = (): readonly BenchmarkCase[] => [
  {
    suite: 'server',
    name: 'GET /health loopback',
    budget: budgets.medium,
    setup: Effect.gen(function* () {
      const server = yield* Effect.acquireRelease(Effect.promise(listenLocalServer), (instance) =>
        Effect.promise(() => closeLocalServer(instance)),
      );

      const address = server.address();

      if (address === null || typeof address === 'string') {
        throw new Error('Expected the HTTP server to bind to a TCP port.');
      }

      const url = `http://127.0.0.1:${address.port}/health`;

      return () => Effect.promise(() => fetchHealth(url));
    }),
  },
];

export const allBenchmarks = (): readonly BenchmarkCase[] => [
  ...coreSuite(),
  ...deckSuite(),
  ...engineSuite(),
  ...serverSuite(),
];

export const runBenchmarkCase = Effect.fn('Benchmarks.runCase')(function* (
  benchmark: BenchmarkCase,
): Effect.fn.Return<BenchmarkResult, unknown, BenchmarkServices> {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const runIteration = yield* benchmark.setup;

      for (let index = 0; index < benchmark.budget.warmup; index += 1) {
        yield* runIteration(index);
      }

      const durations: number[] = [];

      for (let index = 0; index < benchmark.budget.samples; index += 1) {
        const started = yield* Clock.monotonicTimeNanos;

        yield* runIteration(benchmark.budget.warmup + index);

        const finished = yield* Clock.monotonicTimeNanos;

        durations.push(nanosecondsToMilliseconds(finished - started));
      }

      return summarizeDurations(benchmark.suite, benchmark.name, durations);
    }),
  );
});
