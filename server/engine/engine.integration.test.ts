import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Clock, Effect, Fiber, FileSystem, Schema } from 'effect';
import type { Config } from 'effect';

import { circuitNodes, maximumNameLength, parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import type {
  Simulation,
  SimulationUnavailable,
  Solution,
  SolverNote,
} from '../../src/core/simulation.ts';
import {
  buckStage,
  buckStageCircuit,
  buckStageValues,
  healthyState,
  isNearSetpoint,
} from '../../tests/buckStage.ts';
import { buildSimulation, solveOnce } from '../../tests/simulation.ts';
import type { BridgeServices } from './bridgeConnection.ts';
import type { EngineOptions } from './engine.ts';

type FakeBridgeMode =
  | 'quiet'
  | 'malformed'
  | 'malformedIgnoringTerm'
  | 'malformedWhileIdle'
  | 'exitWhileIdle'
  | 'truncated'
  | 'nonFiniteVoltage'
  | 'failedCommand'
  | 'unknownVersion'
  | 'multiLineNotes';

type SolveOutcome =
  | { readonly _tag: 'solved'; readonly solution: Solution }
  | { readonly _tag: 'failed'; readonly notes: readonly SolverNote[] };

const fightingSources = Effect.runSync(
  parseCircuit({
    title: 'fighting_sources',
    elements: [
      { _tag: 'voltageSource', name: 'first', positive: 'rail', negative: 'ground', volts: 1 },
      { _tag: 'voltageSource', name: 'second', positive: 'rail', negative: 'ground', volts: 2 },
      { _tag: 'resistor', name: 'load', positive: 'rail', negative: 'ground', ohms: 1 },
    ],
  }),
);

// The node `floating` connects only through a capacitor, so it has no DC path.
const capacitorOnlyNode = (volts: number, farads = 1e-6) =>
  Effect.runSync(
    parseCircuit({
      title: 'capacitor_only_node',
      elements: [
        { _tag: 'voltageSource', name: 'supply', positive: 'top', negative: 'ground', volts },
        { _tag: 'resistor', name: 'upper', positive: 'top', negative: 'middle', ohms: 1000 },
        { _tag: 'resistor', name: 'lower', positive: 'middle', negative: 'ground', ohms: 1000 },
        {
          _tag: 'capacitor',
          name: 'coupling',
          positive: 'middle',
          negative: 'floating',
          farads,
        },
      ],
    }),
  );

const longNameDivider = (ohms: number) =>
  Effect.runSync(
    parseCircuit({
      title: 'long_name_divider',
      elements: [
        { _tag: 'voltageSource', name: 'supply', positive: 'input', negative: 'ground', volts: 12 },
        {
          _tag: 'resistor',
          name: 'a'.repeat(maximumNameLength),
          positive: 'input',
          negative: 'middle',
          ohms,
        },
        { _tag: 'resistor', name: 'lower', positive: 'middle', negative: 'ground', ohms: 1 },
      ],
    }),
  );

const supplyVolts = buckStageValues.supplyVolts.value;
const shortedLoadOhms = buckStageValues.shortedLoadOhms.value;
const shortedBuckStage = buckStageCircuit({ ...healthyState, loadOhms: shortedLoadOhms });
const shortedRailLimitVolts = 0.2;
const lockedOutSupplyVolts = 3;

const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));

const fakeBridgeScript = fileURLToPath(new URL('./fixtures/fakeBridge.mjs', import.meta.url));
const recordBridgeScript = fileURLToPath(new URL('./fixtures/recordBridge.sh', import.meta.url));

const isProcessAlive = (processIdentifier: number): boolean => {
  try {
    process.kill(processIdentifier, 0);

    return true;
  } catch {
    return false;
  }
};

const temporaryFolder = (prefix: string) =>
  FileSystem.FileSystem.use((fileSystem) => fileSystem.makeTempDirectoryScoped({ prefix }));

const scratchFolder = temporaryFolder('secondbench-engine-test-');

const withSessionRoot = (directory: string) =>
  Effect.updateService(FileSystem.FileSystem, (fileSystem) => ({
    ...fileSystem,
    makeTempDirectoryScoped: (options) =>
      fileSystem.makeTempDirectoryScoped({ ...options, directory }),
  }));

const fakeBridge = (folder: string, mode: FakeBridgeMode) =>
  [process.execPath, fakeBridgeScript, mode, folder] as const;

const readLines = Effect.fn('readLines')(function* (file: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const exists = yield* fileSystem.exists(file);

  if (!exists) {
    return [];
  }

  const contents = yield* fileSystem.readFileString(file);

  return contents.split('\n').filter((line) => line !== '');
});

const readRequests = (folder: string) => readLines(join(folder, 'requests'));

const readProcessIdentifiers = (folder: string) =>
  readLines(join(folder, 'pids')).pipe(Effect.map((lines) => lines.map(Number)));

const waitAttempts = 50;

const waitFor = Effect.fn('waitFor')(function* <Value, Failure, Services>(
  read: Effect.Effect<Value | undefined, Failure, Services>,
): Effect.fn.Return<Value | undefined, Failure, Services> {
  for (let attempt = 0; attempt < waitAttempts; attempt += 1) {
    const value = yield* read;

    if (value !== undefined) {
      return value;
    }

    yield* Effect.sleep('50 millis');
  }

  return undefined;
});

// The stop runs beside the failed request, so a test waits for the exit instead of reading it once.
const hasExited = (processIdentifier: number) => {
  const readExited = Effect.sync(() => (isProcessAlive(processIdentifier) ? undefined : true));

  return waitFor(readExited).pipe(Effect.map((exited) => exited ?? false));
};

const readBridgeRecord = Effect.fn('readBridgeRecord')(function* (record: string) {
  const [recordedIdentifier, folder] = yield* readLines(record);

  if (recordedIdentifier === undefined) {
    return undefined;
  }

  const processIdentifier = Number(recordedIdentifier);

  if (!Number.isInteger(processIdentifier) || processIdentifier <= 0) {
    throw new Error(`${record} holds no process ID.`);
  }

  if (folder === undefined) {
    throw new Error(`${record} holds no session folder.`);
  }

  return { processIdentifier, folder };
});

const requireBridgeRecord = (record: string) =>
  Effect.map(
    (entry: { readonly processIdentifier: number; readonly folder: string } | undefined) => {
      if (entry === undefined) {
        throw new Error(`The stand-in bridge never wrote ${record}.`);
      }

      return entry;
    },
  );

const isShorted = (volts: number | undefined): boolean =>
  volts !== undefined && volts > 0 && volts < shortedRailLimitVolts;

const yieldTimes = (count: number) =>
  Effect.forEach(Array.from({ length: count }), () => Effect.yieldNow);

const stopLimitNanos = 2_500_000_000n;

const delays = Array.from({ length: 40 }, (_, index) => index);

// Every state a warm simulation may move between: two buck topologies, a circuit whose answer
// depends on solver history when it is not reset and on its capacitor value, and one that never
// converges.
const states: readonly Circuit[] = [
  buckStage,
  shortedBuckStage,
  buckStageCircuit({ ...healthyState, loadOhms: buckStageValues.softShortOhms.value }),
  buckStageCircuit({ ...healthyState, supplyVolts: undefined }),
  buckStageCircuit({ ...healthyState, supplyVolts: lockedOutSupplyVolts }),
  capacitorOnlyNode(5),
  capacitorOnlyNode(8),
  capacitorOnlyNode(5, 10e-6),
  fightingSources,
];

const stateAt = (index: number): Circuit => {
  const circuit = states[index];

  if (circuit === undefined) {
    throw new Error(`No state has index ${index}.`);
  }

  return circuit;
};

const outcomeOf = (simulation: Simulation['Service'], circuit: Circuit) =>
  simulation.solve(circuit).pipe(
    Effect.map((solution) => ({ _tag: 'solved', solution }) satisfies SolveOutcome),
    Effect.catchTag('OperatingPointFailed', (failure) =>
      Effect.succeed({ _tag: 'failed', notes: failure.notes } satisfies SolveOutcome),
    ),
  );

const freshOutcomes = new Map<number, SolveOutcome>();

const freshOutcome = Effect.fn('freshOutcome')(function* (
  index: number,
): Effect.fn.Return<SolveOutcome, SimulationUnavailable | Config.ConfigError, BridgeServices> {
  const cached = freshOutcomes.get(index);

  if (cached !== undefined) {
    return cached;
  }

  const circuit = stateAt(index);

  const solveFresh = buildSimulation().pipe(
    Effect.flatMap((simulation) => outcomeOf(simulation, circuit)),
  );

  const outcome = yield* Effect.scoped(solveFresh);

  freshOutcomes.set(index, outcome);

  return outcome;
});

const stateIndex = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 0, maximum: states.length - 1 })),
);

const stateOrder = Schema.NonEmptyArray(stateIndex).pipe(
  Schema.check(Schema.isMaxLength(states.length)),
);

describe('ngspice simulation', () => {
  it.effect('solves every node of a loaded buck stage in one solve', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(buckStage);

      expect([...solution.nodeVolts.keys()].toSorted()).toEqual(
        [...circuitNodes(buckStage)].toSorted(),
      );

      expect(isNearSetpoint(solution.nodeVolts.get('rail_sense'))).toBe(true);
      expect(solution.nodeVolts.get('input')).toBeCloseTo(supplyVolts, 9);
      expect(solution.nodeVolts.get('ground')).toBe(0);
      expect(solution.notes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('reports the singular matrix and the aids behind a node only a capacitor reaches', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(capacitorOnlyNode(5));

      expect(solution.notes).toContainEqual({ _tag: 'singularMatrix', node: 'floating' });

      expect(solution.notes).toContainEqual({
        _tag: 'convergenceAid',
        aid: 'transientOperatingPoint',
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('fails a solve that does not converge with OperatingPointFailed and its notes', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(solveOnce(fightingSources));

      expect(error._tag).toBe('OperatingPointFailed');
      expect(error._tag === 'OperatingPointFailed' && error.notes.length > 0).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.prop(
    'gives every state the solution a fresh simulation gives, in any order',
    { order: stateOrder },
    ({ order }) =>
      Effect.gen(function* () {
        const simulation = yield* buildSimulation();

        for (const index of order) {
          const warm = yield* outcomeOf(simulation, stateAt(index));
          const fresh = yield* freshOutcome(index);

          expect({ state: index, outcome: warm }).toEqual({ state: index, outcome: fresh });
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    { timeout: 120_000, arbitrary: { runs: 40 } },
  );

  it.effect('alters a device with the longest name a circuit allows', () =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();

      yield* simulation.solve(longNameDivider(1));
      const solution = yield* simulation.solve(longNameDivider(3));

      expect(solution.nodeVolts.get('middle')).toBeCloseTo(3, 9);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('solves a changed capacitor as a fresh simulation does', () =>
    Effect.gen(function* () {
      const small = capacitorOnlyNode(5);
      const large = capacitorOnlyNode(5, 10e-6);
      const freshSmall = yield* Effect.scoped(solveOnce(small));
      const freshLarge = yield* Effect.scoped(solveOnce(large));
      const simulation = yield* buildSimulation();

      yield* simulation.solve(small);
      const warmLarge = yield* simulation.solve(large);

      expect(freshLarge).not.toEqual(freshSmall);
      expect(warmLarge).toEqual(freshLarge);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('solves a changed supply voltage as a fresh simulation does', () =>
    Effect.gen(function* () {
      const lockedOut = buckStageCircuit({ ...healthyState, supplyVolts: lockedOutSupplyVolts });
      const freshHealthy = yield* Effect.scoped(solveOnce(buckStage));
      const freshLockedOut = yield* Effect.scoped(solveOnce(lockedOut));
      const simulation = yield* buildSimulation();

      yield* simulation.solve(buckStage);
      const warmLockedOut = yield* simulation.solve(lockedOut);

      expect(freshLockedOut).not.toEqual(freshHealthy);
      expect(warmLockedOut).toEqual(freshLockedOut);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('keeps concurrent solves of two states on one simulation apart', () =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();
      const wrongOutcomes: string[] = [];

      for (const delay of delays) {
        const healthy = yield* Effect.forkChild(simulation.solve(buckStage));

        yield* yieldTimes(delay);

        const shorted = yield* Effect.forkChild(simulation.solve(shortedBuckStage));

        const [healthyRail, shortedRail] = yield* Effect.all([
          Fiber.join(healthy),
          Fiber.join(shorted),
        ]).pipe(
          Effect.map((solutions) => solutions.map((item) => item.nodeVolts.get('rail_sense'))),
        );

        if (!isNearSetpoint(healthyRail) || !isShorted(shortedRail)) {
          wrongOutcomes.push(`delay ${delay}`);
        }
      }

      expect(wrongOutcomes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('answers the solve after an interrupted one from a working bridge', () =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();
      const wrongOutcomes: string[] = [];

      for (const delay of delays) {
        const solving = yield* Effect.forkChild(simulation.solve(buckStage));

        yield* yieldTimes(delay);
        yield* Fiber.interrupt(solving);

        const solved = yield* Effect.result(simulation.solve(shortedBuckStage));

        const rail =
          solved._tag === 'Success' ? solved.success.nodeVolts.get('rail_sense') : undefined;

        if (!isShorted(rail)) {
          wrongOutcomes.push(`delay ${delay}`);
        }
      }

      expect(wrongOutcomes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    ['EngineUnavailable', ['/nonexistent/bridge']],
    ['EngineExited', ['true']],
  ] as const)(
    'fails with SimulationUnavailable caused by %s when the bridge cannot serve',
    ([cause, command]) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(solveOnce(buckStage, { command, sandbox: false }));

        expect(error).toMatchObject({ _tag: 'SimulationUnavailable', cause: { _tag: cause } });
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    'fails with SimulationUnavailable caused by EngineTimeout when the bridge does not answer in time',
    () =>
      Effect.gen(function* () {
        const options: EngineOptions = {
          command: ['sleep', '5'],
          timeout: '200 millis',
          sandbox: false,
        };

        const error = yield* Effect.flip(solveOnce(buckStage, options));

        expect(error).toMatchObject({
          _tag: 'SimulationUnavailable',
          cause: { _tag: 'EngineTimeout' },
        });
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('stops a bridge that ignores SIGTERM when its solve is interrupted', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const command = ['sh', recordBridgeScript, record, '--ignore-term', 'sleep', '30'] as const;
      const solving = yield* Effect.forkChild(solveOnce(buckStage, { command, sandbox: false }));

      const { processIdentifier } = yield* waitFor(readBridgeRecord(record)).pipe(
        requireBridgeRecord(record),
      );

      const started = yield* Clock.monotonicTimeNanos;

      yield* Fiber.interrupt(solving);

      const stopped = yield* Clock.monotonicTimeNanos;

      expect(stopped - started).toBeLessThan(stopLimitNanos);
      expect(isProcessAlive(processIdentifier)).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('solves when the temporary folder path has a space', () =>
    Effect.gen(function* () {
      const root = yield* temporaryFolder('secondbench space ');
      const record = join(root, 'bridge');
      const command = ['sh', recordBridgeScript, record, bridgePath] as const;

      const solution = yield* solveOnce(buckStage, { command, sandbox: false }).pipe(
        withSessionRoot(root),
      );

      const { folder: sessionFolder } = yield* readBridgeRecord(record).pipe(
        requireBridgeRecord(record),
      );

      expect(sessionFolder).toContain(' ');
      expect(isNearSetpoint(solution.nodeVolts.get('rail_sense'))).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('solves in the sandbox when the temporary folder path has a space', () =>
    Effect.gen(function* () {
      const root = yield* temporaryFolder('secondbench space ');
      const solution = yield* solveOnce(buckStage).pipe(withSessionRoot(root));

      expect(isNearSetpoint(solution.nodeVolts.get('rail_sense'))).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  // The sandbox cannot see the recording script, so it records only when the command runs on the host.
  it.effect('runs the bridge command in the sandbox when the options do not say otherwise', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const command = ['/bin/sh', recordBridgeScript, record, bridgePath] as const;
      const error = yield* Effect.flip(solveOnce(buckStage, { command }));
      const hostRecord = yield* readLines(record);

      expect(error).toMatchObject({
        _tag: 'SimulationUnavailable',
        cause: { _tag: 'EngineExited' },
      });

      expect(hostRecord).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('stops the bridge and removes its folder when the simulation scope closes', () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const command = ['sh', recordBridgeScript, record, bridgePath] as const;

      yield* Effect.scoped(solveOnce(buckStage, { command, sandbox: false }));

      const { processIdentifier, folder: sessionFolder } = yield* readBridgeRecord(record).pipe(
        requireBridgeRecord(record),
      );

      expect(isProcessAlive(processIdentifier)).toBe(false);
      expect(yield* fileSystem.exists(sessionFolder)).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('closes a simulation whose bridge ignores SIGTERM within the stop limit', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const command = ['sh', recordBridgeScript, record, '--ignore-term', bridgePath] as const;
      const started = yield* Clock.monotonicTimeNanos;

      yield* Effect.scoped(solveOnce(buckStage, { command, sandbox: false }));

      const stopped = yield* Clock.monotonicTimeNanos;

      const { processIdentifier } = yield* readBridgeRecord(record).pipe(
        requireBridgeRecord(record),
      );

      expect(stopped - started).toBeLessThan(stopLimitNanos);
      expect(isProcessAlive(processIdentifier)).toBe(false);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('stops the bridge after a malformed frame and starts a new one for the next solve', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformed');
      const simulation = yield* buildSimulation({ command, sandbox: false });
      const first = yield* Effect.flip(simulation.solve(buckStage));
      const [firstBridge = 0] = yield* readProcessIdentifiers(folder);
      const second = yield* Effect.flip(simulation.solve(buckStage));

      expect(first).toMatchObject({
        _tag: 'SimulationUnavailable',
        cause: { _tag: 'EngineProtocolError' },
      });

      expect(second).toMatchObject({
        _tag: 'SimulationUnavailable',
        cause: { _tag: 'EngineProtocolError' },
      });

      expect(yield* hasExited(firstBridge)).toBe(true);
      expect(yield* readProcessIdentifiers(folder)).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('starts a new bridge for the solve after a malformed frame between solves', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedWhileIdle');
      const simulation = yield* buildSimulation({ command, sandbox: false });

      yield* Effect.flip(simulation.solve(buckStage));
      yield* Effect.sleep('300 millis');

      const [firstBridge = 0] = yield* readProcessIdentifiers(folder);

      yield* Effect.flip(simulation.solve(buckStage));

      expect(yield* hasExited(firstBridge)).toBe(true);
      expect(yield* readProcessIdentifiers(folder)).toHaveLength(2);
      const requests = yield* readRequests(folder);
      const versionRequests = requests.filter((line) => line === 'command version -s');

      expect(versionRequests).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('starts a new bridge for the solve after the bridge exits between solves', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'exitWhileIdle');
      const simulation = yield* buildSimulation({ command, sandbox: false });

      yield* Effect.flip(simulation.solve(buckStage));
      yield* Effect.sleep('300 millis');

      const second = yield* Effect.flip(simulation.solve(buckStage));

      expect(second._tag).toBe('OperatingPointFailed');
      expect(yield* readProcessIdentifiers(folder)).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('reads the vectors of each solve in one request', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'quiet');
      const simulation = yield* buildSimulation({ command, sandbox: false });

      const countVectorRequests = readRequests(folder).pipe(
        Effect.map((requests) => requests.filter((line) => line === 'vectors').length),
      );

      yield* Effect.flip(simulation.solve(buckStage));
      const afterLoad = yield* countVectorRequests;
      yield* Effect.flip(simulation.solve(shortedBuckStage));
      const afterAlter = yield* countVectorRequests;

      expect([afterLoad, afterAlter]).toEqual([1, 2]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('reads each note of an output frame that holds several lines', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;

      const command = fakeBridge(folder, 'multiLineNotes');
      const error = yield* Effect.flip(solveOnce(buckStage, { command, sandbox: false }));

      expect(error._tag === 'OperatingPointFailed' && error.notes).toEqual([
        { _tag: 'singularMatrix', node: 'rail' },
        { _tag: 'convergenceAid', aid: 'trueGmin' },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('keeps the bridge after a solve that does not converge', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'quiet');
      const simulation = yield* buildSimulation({ command, sandbox: false });

      const first = yield* Effect.flip(simulation.solve(buckStage));
      const second = yield* Effect.flip(simulation.solve(buckStage));

      expect([first._tag, second._tag]).toEqual(['OperatingPointFailed', 'OperatingPointFailed']);
      expect(yield* readProcessIdentifiers(folder)).toHaveLength(1);
      expect(yield* readRequests(folder)).toContain('command reset');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([
    ['unknownVersion', 'EngineProtocolError'],
    ['failedCommand', 'EngineCommandFailed'],
    ['truncated', 'EngineProtocolError'],
  ] as const)(
    'reports a bridge in mode %s as SimulationUnavailable caused by %s and stops it',
    ([mode, cause]) =>
      Effect.gen(function* () {
        const folder = yield* scratchFolder;

        const command = fakeBridge(folder, mode);
        const error = yield* Effect.flip(solveOnce(buckStage, { command, sandbox: false }));

        const [bridge = 0] = yield* readProcessIdentifiers(folder);

        expect(error).toMatchObject({ _tag: 'SimulationUnavailable', cause: { _tag: cause } });
        expect(yield* hasExited(bridge)).toBe(true);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live('reports a malformed reply as a protocol error when the bridge is slow to stop', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedIgnoringTerm');

      const error = yield* Effect.flip(
        solveOnce(buckStage, { command, timeout: '300 millis', sandbox: false }),
      );

      expect(error).toMatchObject({
        _tag: 'SimulationUnavailable',
        cause: { _tag: 'EngineProtocolError' },
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('removes the folder of each failed start while the simulation stays open', () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const folder = yield* scratchFolder;
      const root = yield* temporaryFolder('secondbench-engine-test-root-');
      const sessionRoot = yield* fileSystem.realPath(root);
      const record = join(folder, 'bridge');
      const standIn = fakeBridge(folder, 'unknownVersion');
      const command = ['sh', recordBridgeScript, record, ...standIn] as const;

      const simulation = yield* buildSimulation({ command, sandbox: false }).pipe(
        withSessionRoot(root),
      );

      const readSession = readBridgeRecord(record).pipe(requireBridgeRecord(record));

      yield* Effect.flip(simulation.solve(buckStage));

      const firstSession = yield* readSession;

      yield* Effect.flip(simulation.solve(buckStage));

      const secondSession = yield* readSession;
      const sessionFolders = [firstSession.folder, secondSession.folder];
      const sessionRoots = sessionFolders.map((sessionFolder) => dirname(sessionFolder));

      expect(firstSession.folder).not.toBe(secondSession.folder);
      expect(sessionRoots).toEqual([sessionRoot, sessionRoot]);
      expect(yield* fileSystem.readDirectory(root)).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('fails a solve whose voltage is not finite', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'nonFiniteVoltage');
      const error = yield* Effect.flip(solveOnce(buckStage, { command, sandbox: false }));

      expect(error._tag).toBe('OperatingPointFailed');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
