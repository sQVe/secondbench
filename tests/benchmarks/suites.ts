import { Clock, Effect, Exit, FileSystem, Path, Scope } from 'effect';

import type { BridgeServices } from '../../server/engine/bridgeConnection.ts';
import { readBridgeFrames } from '../../server/engine/bridgeFrame.ts';
import { alterCommands, buildDeck, nodeName } from '../../server/engine/deck.ts';
import type { EngineOptions } from '../../server/engine/engine.ts';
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

type TimedIteration = (iteration: number) => Effect.Effect<number, unknown, BenchmarkServices>;

export interface BenchmarkCase {
  readonly suite: string;
  readonly name: string;
  readonly budget: SampleBudget;
  readonly setup: Effect.Effect<TimedIteration, unknown, BenchmarkServices | Scope.Scope>;
}

type WarmEnginePath = 'unchanged' | 'alter' | 'reload';

interface EngineVariant {
  readonly suite: string;
  readonly label: string | undefined;
  readonly options: EngineOptions;
}

interface WarmEngineSpec {
  readonly name: string;
  readonly base: Circuit;
  readonly first: Circuit;
  readonly second: Circuit;
  readonly expectedPath: WarmEnginePath;
  readonly budget: SampleBudget;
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
  sandboxCold: { warmup: 5, samples: 30 },
} as const satisfies Record<string, SampleBudget>;

const timedOperation = (
  operation: (iteration: number) => Effect.Effect<unknown, unknown, BenchmarkServices>,
): TimedIteration =>
  Effect.fn('Benchmarks.timedOperation')(function* (iteration: number) {
    const started = yield* Clock.monotonicTimeNanos;

    yield* operation(iteration);

    const finished = yield* Clock.monotonicTimeNanos;

    return nanosecondsToMilliseconds(finished - started);
  });

const syncBenchmark = (
  suite: string,
  name: string,
  budget: SampleBudget,
  operation: (iteration: number) => unknown,
  validate?: () => void,
): BenchmarkCase => ({
  suite,
  name,
  budget,
  setup: Effect.sync(() => {
    validate?.();

    return timedOperation((iteration) => Effect.sync(() => operation(iteration)));
  }),
});

const alteredLoadValues = {
  firstOhms: {
    value: 3.4,
    provenance: 'estimated',
    basis: 'A small load shift from 3.3 ohms for warm alter benchmarks.',
  },
  secondOhms: {
    value: 3.5,
    provenance: 'estimated',
    basis: 'A second load shift from 3.3 ohms so alternating warm solves always alter.',
  },
} as const;

const firstAlteredLoadOhms = alteredLoadValues.firstOhms.value;
const secondAlteredLoadOhms = alteredLoadValues.secondOhms.value;

const mediumBoardSpec = { railCount: 5, passivePairsPerRail: 30 } as const;
const largeBoardSpec = { railCount: 10, passivePairsPerRail: 50 } as const;
const fullBoardSpec = { railCount: 20, passivePairsPerRail: 70 } as const;

const buckHealthy = buckStageCircuit(healthyState);
const buckAlteredA = buckStageCircuit({ ...healthyState, loadOhms: firstAlteredLoadOhms });
const buckAlteredB = buckStageCircuit({ ...healthyState, loadOhms: secondAlteredLoadOhms });
const buckNoSupply = buckStageCircuit({ ...healthyState, supplyVolts: undefined });

const buckHealthyInput = {
  title: buckHealthy.title,
  elements: buckHealthy.elements,
};

const mediumBoardInput = syntheticBoardInput(mediumBoardSpec);
const largeBoardInput = syntheticBoardInput(largeBoardSpec);
const fullBoardInput = syntheticBoardInput(fullBoardSpec);

const mediumBoardBase = syntheticBoardCircuit(mediumBoardSpec);

const mediumBoardA = syntheticBoardCircuit({
  ...mediumBoardSpec,
  primaryLoadOhms: firstAlteredLoadOhms,
});

const mediumBoardB = syntheticBoardCircuit({
  ...mediumBoardSpec,
  primaryLoadOhms: secondAlteredLoadOhms,
});

const largeBoardBase = syntheticBoardCircuit(largeBoardSpec);

const largeBoardA = syntheticBoardCircuit({
  ...largeBoardSpec,
  primaryLoadOhms: firstAlteredLoadOhms,
});

const largeBoardB = syntheticBoardCircuit({
  ...largeBoardSpec,
  primaryLoadOhms: secondAlteredLoadOhms,
});

const fullBoardBase = syntheticBoardCircuit(fullBoardSpec);

const fullBoardA = syntheticBoardCircuit({
  ...fullBoardSpec,
  primaryLoadOhms: firstAlteredLoadOhms,
});

const fullBoardB = syntheticBoardCircuit({
  ...fullBoardSpec,
  primaryLoadOhms: secondAlteredLoadOhms,
});

const largeBoardVectorNames = [...circuitNodes(largeBoardBase)].map(nodeName);
const fullBoardVectorNames = [...circuitNodes(fullBoardBase)].map(nodeName);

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
    setup: Effect.succeed(timedOperation(() => parseCircuit(buckHealthyInput))),
  },
  {
    suite: 'core',
    name: 'parseCircuit (322 elements)',
    budget: budgets.heavy,
    setup: Effect.succeed(timedOperation(() => parseCircuit(mediumBoardInput))),
  },
  {
    suite: 'core',
    name: 'parseCircuit (1042 elements)',
    budget: budgets.largeParse,
    setup: Effect.succeed(timedOperation(() => parseCircuit(largeBoardInput))),
  },
  {
    suite: 'core',
    name: 'parseCircuit (2882 elements)',
    budget: budgets.fullParse,
    setup: Effect.succeed(timedOperation(() => parseCircuit(fullBoardInput))),
  },
  syncBenchmark('core', 'circuitNodes (2882 elements)', budgets.fast, () =>
    circuitNodes(fullBoardBase),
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

      return timedOperation(() => parseSignature(parsed));
    }),
  },
];

const assertSingleAlter = (label: string, loaded: Circuit, target: Circuit): void => {
  const alters = alterCommands(loaded, target);

  if (alters?.length !== 1) {
    throw new Error(`${label}: expected exactly 1 alter command.`);
  }
};

const assertVectorsReply = (
  label: string,
  bytes: Uint8Array,
  expectedVectorCount: number,
): void => {
  const decoded = readBridgeFrames(bytes);
  const expectedFrameCount = expectedVectorCount + 1;

  if (decoded._tag !== 'read') {
    throw new Error(`${label}: fixture failed to decode (${decoded.reason}).`);
  }

  if (decoded.rest.length > 0 || decoded.frames.length !== expectedFrameCount) {
    throw new Error(`${label}: expected ${expectedFrameCount} complete frames.`);
  }
};

const hasAlters = (alters: readonly string[] | undefined): boolean => (alters?.length ?? 0) > 0;

const warmPathValidators: Record<WarmEnginePath, (spec: WarmEngineSpec) => boolean> = {
  unchanged: (spec) =>
    alterCommands(spec.base, spec.first)?.length === 0 &&
    alterCommands(spec.base, spec.second)?.length === 0,
  alter: (spec) =>
    hasAlters(alterCommands(spec.base, spec.first)) &&
    hasAlters(alterCommands(spec.base, spec.second)),
  reload: (spec) =>
    alterCommands(spec.base, spec.first) === undefined &&
    alterCommands(spec.first, spec.second) === undefined,
};

const assertWarmPath = (spec: WarmEngineSpec): void => {
  if (!warmPathValidators[spec.expectedPath](spec)) {
    throw new Error(`${spec.name}: fixtures do not exercise the ${spec.expectedPath} warm path.`);
  }
};

const deckSuite = (): readonly BenchmarkCase[] => [
  syncBenchmark('deck', 'buildDeck (8 elements)', budgets.micro, () => buildDeck(buckHealthy)),
  syncBenchmark('deck', 'buildDeck (1042 elements)', budgets.medium, () =>
    buildDeck(largeBoardBase),
  ),
  syncBenchmark('deck', 'buildDeck (2882 elements)', budgets.heavy, () => buildDeck(fullBoardBase)),
  syncBenchmark(
    'deck',
    'alterCommands (1042 elements, 1 change)',
    budgets.medium,
    () => alterCommands(largeBoardBase, largeBoardA),
    () => {
      assertSingleAlter('alterCommands (1042 elements, 1 change)', largeBoardBase, largeBoardA);
    },
  ),
  syncBenchmark(
    'deck',
    'alterCommands (2882 elements, 1 change)',
    budgets.moderate,
    () => alterCommands(fullBoardBase, fullBoardA),
    () => {
      assertSingleAlter('alterCommands (2882 elements, 1 change)', fullBoardBase, fullBoardA);
    },
  ),
  syncBenchmark(
    'deck',
    'readBridgeFrames (532 vectors)',
    budgets.medium,
    () => readBridgeFrames(largeBoardReplyBytes),
    () => {
      assertVectorsReply(
        'readBridgeFrames (532 vectors)',
        largeBoardReplyBytes,
        largeBoardVectorNames.length,
      );
    },
  ),
  syncBenchmark(
    'deck',
    'readBridgeFrames (1462 vectors)',
    budgets.moderate,
    () => readBridgeFrames(fullBoardReplyBytes),
    () => {
      assertVectorsReply(
        'readBridgeFrames (1462 vectors)',
        fullBoardReplyBytes,
        fullBoardVectorNames.length,
      );
    },
  ),
  syncBenchmark(
    'deck',
    'readSolverNotes (12 lines)',
    budgets.micro,
    () => readSolverNotes(sampleSolverOutput),
    () => {
      if (readSolverNotes(sampleSolverOutput).length === 0) {
        throw new Error('readSolverNotes (12 lines): expected sample output to produce notes.');
      }
    },
  ),
];

const defaultEngine: EngineVariant = { suite: 'engine', label: undefined, options: {} };

const variantName = (name: string, variant: EngineVariant): string =>
  variant.label === undefined ? name : `${name}, ${variant.label}`;

const coldEngineCase = (
  name: string,
  circuit: Circuit,
  budget: SampleBudget,
  variant: EngineVariant = defaultEngine,
): BenchmarkCase => ({
  suite: variant.suite,
  name: variantName(name, variant),
  budget,
  setup: Effect.succeed(() =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();

      return yield* Effect.gen(function* () {
        const started = yield* Clock.monotonicTimeNanos;

        yield* solveOnce(circuit, variant.options).pipe(Scope.provide(scope));

        const finished = yield* Clock.monotonicTimeNanos;

        return nanosecondsToMilliseconds(finished - started);
      }).pipe(Effect.ensuring(Scope.close(scope, Exit.void)));
    }),
  ),
});

const warmEngineCase = (
  spec: WarmEngineSpec,
  variant: EngineVariant = defaultEngine,
): BenchmarkCase => ({
  suite: variant.suite,
  name: variantName(spec.name, variant),
  budget: spec.budget,
  setup: Effect.gen(function* () {
    assertWarmPath(spec);

    const simulation = yield* buildSimulation(variant.options);

    yield* simulation.solve(spec.base);

    return timedOperation((iteration: number) => {
      const circuit = iteration % 2 === 0 ? spec.first : spec.second;

      return simulation.solve(circuit);
    });
  }),
});

const engineSuite = (): readonly BenchmarkCase[] => [
  coldEngineCase('cold solve (8 elements)', buckHealthy, budgets.engineColdSmall),
  warmEngineCase({
    name: 'warm solve unchanged (8 elements)',
    base: buckHealthy,
    first: buckHealthy,
    second: buckHealthy,
    expectedPath: 'unchanged',
    budget: budgets.engineWarmFast,
  }),
  warmEngineCase({
    name: 'warm solve alter (8 elements)',
    base: buckHealthy,
    first: buckAlteredA,
    second: buckAlteredB,
    expectedPath: 'alter',
    budget: budgets.engineWarmFast,
  }),
  warmEngineCase({
    name: 'warm solve topology reload (7-8 elements)',
    base: buckHealthy,
    first: buckNoSupply,
    second: buckHealthy,
    expectedPath: 'reload',
    budget: budgets.engineWarmMedium,
  }),
  warmEngineCase({
    name: 'warm solve alter (322 elements)',
    base: mediumBoardBase,
    first: mediumBoardA,
    second: mediumBoardB,
    expectedPath: 'alter',
    budget: budgets.engineWarmMedium,
  }),
  warmEngineCase({
    name: 'warm solve alter (1042 elements)',
    base: largeBoardBase,
    first: largeBoardA,
    second: largeBoardB,
    expectedPath: 'alter',
    budget: budgets.engineWarmLarge,
  }),
  coldEngineCase('cold solve (1042 elements)', largeBoardBase, budgets.engineColdLarge),
  warmEngineCase({
    name: 'warm solve alter (2882 elements)',
    base: fullBoardBase,
    first: fullBoardA,
    second: fullBoardB,
    expectedPath: 'alter',
    budget: budgets.engineWarmFull,
  }),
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

      return timedOperation(() => Effect.promise(() => fetchHealth(url)));
    }),
  },
];

const sandboxVariants: readonly EngineVariant[] = [
  { suite: 'sandbox', label: 'sandboxed', options: { sandbox: true } },
  { suite: 'sandbox', label: 'unsandboxed', options: { sandbox: false } },
];

// Both variants run in one process, so they see the same machine state.
const sandboxSuite = (): readonly BenchmarkCase[] =>
  sandboxVariants.flatMap((variant) => [
    coldEngineCase('cold solve (8 elements)', buckHealthy, budgets.sandboxCold, variant),
    warmEngineCase(
      {
        name: 'warm solve alter (8 elements)',
        base: buckHealthy,
        first: buckAlteredA,
        second: buckAlteredB,
        expectedPath: 'alter',
        budget: budgets.engineWarmFast,
      },
      variant,
    ),
    warmEngineCase(
      {
        name: 'warm solve topology reload (7-8 elements)',
        base: buckHealthy,
        first: buckNoSupply,
        second: buckHealthy,
        expectedPath: 'reload',
        budget: budgets.heavy,
      },
      variant,
    ),
  ]);

export const allBenchmarks = (): readonly BenchmarkCase[] => [
  ...coreSuite(),
  ...deckSuite(),
  ...engineSuite(),
  ...sandboxSuite(),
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
        const elapsed = yield* runIteration(benchmark.budget.warmup + index);

        durations.push(elapsed);
      }

      return summarizeDurations(benchmark.suite, benchmark.name, durations);
    }),
  );
});
