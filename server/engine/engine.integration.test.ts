import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from '@effect/vitest';
import { Effect, Fiber, Schema } from 'effect';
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

const isProcessAlive = (processIdentifier: number): boolean => {
  try {
    process.kill(processIdentifier, 0);

    return true;
  } catch {
    return false;
  }
};

const scratchFolder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), 'secondbench-engine-test-'))),
  (folder) =>
    Effect.sync(() => {
      rmSync(folder, { recursive: true, force: true });
    }),
);

// Points TMPDIR at a fresh folder while the scope is open, so a test can see each session folder.
const temporaryRoot = (prefix: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const folder = mkdtempSync(join(tmpdir(), prefix));
      const previous = process.env['TMPDIR'];

      process.env['TMPDIR'] = folder;

      return { folder, previous };
    }),
    ({ folder, previous }) =>
      Effect.sync(() => {
        if (previous === undefined) {
          delete process.env['TMPDIR'];
        } else {
          process.env['TMPDIR'] = previous;
        }

        rmSync(folder, { recursive: true, force: true });
      }),
  ).pipe(Effect.map(({ folder }) => folder));

const sessionFolders = (root: string): readonly string[] =>
  readdirSync(root).filter((name) => name.startsWith('secondbench-engine-'));

// A stand-in bridge that records each process ID and every request line, and answers each request
// with the frames its mode names.
const fakeBridgeSource = `
const { appendFileSync } = require('node:fs');
const [mode, folder] = process.argv.slice(2);
if (mode === 'malformedIgnoringTerm') {
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
}
const frame = (kind, payload) => {
  const header = Buffer.alloc(5);
  header.writeUInt32LE(payload.length, 0);
  header[4] = kind;
  process.stdout.write(Buffer.concat([header, payload]));
};
const vector = (name, value) => {
  const nameBytes = Buffer.from(name);
  const payload = Buffer.alloc(16 + nameBytes.length);
  payload.writeUInt32LE(nameBytes.length, 0);
  nameBytes.copy(payload, 4);
  payload.writeUInt32LE(1, 4 + nameBytes.length);
  payload.writeDoubleLE(value, 8 + nameBytes.length);
  frame(2, payload);
};
const done = () => frame(4, Buffer.from([0, 0, 0, 0]));
let requests = 0;
appendFileSync(folder + '/pids', process.pid + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(folder + '/requests', line + '\\n');
  requests += 1;
  if (mode !== 'unknownVersion' && line === 'command version -s') {
    frame(1, Buffer.from('stdout ** ngspice-47 shared library\\nstdout ** Creation Date: today'));
  }
  if (mode.startsWith('malformed') && mode !== 'malformedWhileIdle' && requests > 2) {
    frame(9, Buffer.alloc(0));
    return;
  }
  if (mode === 'truncated' && requests > 2) {
    process.stdout.write(Buffer.from([4, 0]), () => process.exit(0));
    return;
  }
  if (mode === 'nonFiniteVoltage' && line === 'vectors') {
    for (const node of ['input', 'switch_node', 'rail', 'rail_sense']) {
      vector('n_' + node, node === 'rail_sense' ? Number.NaN : 1);
    }
  }
  if (mode === 'multiLineNotes' && line === 'command op') {
    frame(1, Buffer.from('stderr Warning: singular matrix:  check node n_rail\\nstderr Note: Starting true gmin stepping\\n'));
  }
  if (mode === 'failedCommand' && line.startsWith('command source')) {
    frame(4, Buffer.from([1, 0, 0, 0]));
    return;
  }
  done();
  if (mode === 'exitWhileIdle' && line === 'command destroy all') {
    setTimeout(() => process.exit(0), 50);
  }
  if (mode === 'malformedWhileIdle' && line === 'command destroy all') {
    setTimeout(() => frame(9, Buffer.alloc(0)), 50);
  }
});
`;

const fakeBridge = (folder: string, mode: FakeBridgeMode) => {
  const script = join(folder, 'fakeBridge.cjs');

  writeFileSync(script, fakeBridgeSource);

  return [process.execPath, script, mode, folder] as const;
};

const readLines = (file: string): readonly string[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
    : [];

const readRequests = (folder: string): readonly string[] => readLines(join(folder, 'requests'));

const readProcessIdentifiers = (folder: string): readonly number[] =>
  readLines(join(folder, 'pids')).map(Number);

const waitAttempts = 50;

const waitFor = Effect.fn('waitFor')(function* <Value>(
  read: () => Value | undefined,
): Effect.fn.Return<Value | undefined> {
  for (let attempt = 0; attempt < waitAttempts; attempt += 1) {
    const value = read();

    if (value !== undefined) {
      return value;
    }

    yield* Effect.sleep('50 millis');
  }

  return undefined;
});

// The stop runs beside the failed request, so a test waits for the exit instead of reading it once.
const hasExited = (processIdentifier: number) => {
  const readExited = () => (isProcessAlive(processIdentifier) ? undefined : true);

  return waitFor(readExited).pipe(Effect.map((exited) => exited ?? false));
};

const readRecordedProcess = (record: string): number | undefined => {
  if (!existsSync(record)) {
    return undefined;
  }

  const processIdentifier = Number(readFileSync(record, 'utf8'));

  if (!Number.isInteger(processIdentifier) || processIdentifier <= 0) {
    throw new Error(`${record} holds no process ID.`);
  }

  return processIdentifier;
};

const waitForRecordedProcess = (record: string) =>
  waitFor(() => readRecordedProcess(record)).pipe(
    Effect.filterOrElse(
      (processIdentifier) => processIdentifier !== undefined,
      () => Effect.die(new Error(`The stand-in bridge never wrote ${record}.`)),
    ),
  );

const isShorted = (volts: number | undefined): boolean =>
  volts !== undefined && volts > 0 && volts < shortedRailLimitVolts;

const yieldTimes = (count: number) =>
  Effect.forEach(Array.from({ length: count }), () => Effect.yieldNow);

const stopLimitMillis = 2500;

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
): Effect.fn.Return<SolveOutcome, SimulationUnavailable | Config.ConfigError> {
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
    }),
  );

  it.effect('reports the singular matrix and the aids behind a node only a capacitor reaches', () =>
    Effect.gen(function* () {
      const solution = yield* solveOnce(capacitorOnlyNode(5));

      expect(solution.notes).toContainEqual({ _tag: 'singularMatrix', node: 'floating' });

      expect(solution.notes).toContainEqual({
        _tag: 'convergenceAid',
        aid: 'transientOperatingPoint',
      });
    }),
  );

  it.effect('fails a solve that does not converge with OperatingPointFailed and its notes', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(solveOnce(fightingSources));

      expect(error._tag).toBe('OperatingPointFailed');
      expect(error._tag === 'OperatingPointFailed' && error.notes.length > 0).toBe(true);
    }),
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
      }).pipe(Effect.scoped),
    { timeout: 120_000, arbitrary: { runs: 40 } },
  );

  it.effect('alters a device with the longest name a circuit allows', () =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();

      yield* simulation.solve(longNameDivider(1));
      const solution = yield* simulation.solve(longNameDivider(3));

      expect(solution.nodeVolts.get('middle')).toBeCloseTo(3, 9);
    }),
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
    }),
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
    }),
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
    }),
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
    }),
  );

  it.effect.each([
    ['EngineUnavailable', ['/nonexistent/bridge']],
    ['EngineExited', ['true']],
  ] as const)(
    'fails with SimulationUnavailable caused by %s when the bridge cannot serve',
    ([cause, command]) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(solveOnce(buckStage, { command }));

        expect(error).toMatchObject({ _tag: 'SimulationUnavailable', cause: { _tag: cause } });
      }),
  );

  it.live(
    'fails with SimulationUnavailable caused by EngineTimeout when the bridge does not answer in time',
    () =>
      Effect.gen(function* () {
        const options: EngineOptions = { command: ['sleep', '5'], timeout: '200 millis' };
        const error = yield* Effect.flip(solveOnce(buckStage, options));

        expect(error).toMatchObject({
          _tag: 'SimulationUnavailable',
          cause: { _tag: 'EngineTimeout' },
        });
      }),
  );

  it.live('stops a bridge that ignores SIGTERM when its solve is interrupted', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `trap "" TERM; echo $$ > '${record}.partial'; mv '${record}.partial' '${record}'; exec sleep 30`;

      const solving = yield* Effect.forkChild(
        solveOnce(buckStage, { command: ['sh', '-c', script] }),
      );

      const processIdentifier = yield* waitForRecordedProcess(record);
      const started = performance.now();

      yield* Fiber.interrupt(solving);

      expect(performance.now() - started).toBeLessThan(stopLimitMillis);
      expect(isProcessAlive(processIdentifier)).toBe(false);
    }),
  );

  it.effect('solves when the temporary folder path has a space', () =>
    Effect.gen(function* () {
      const root = yield* temporaryRoot('secondbench space ');
      const solution = yield* solveOnce(buckStage);

      expect(root).toContain(' ');
      expect(isNearSetpoint(solution.nodeVolts.get('rail_sense'))).toBe(true);
    }),
  );

  it.effect('stops the bridge and removes its folder when the simulation scope closes', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `printf '%s\\n%s' $$ "$PWD" > '${record}'; exec '${bridgePath}'`;

      yield* Effect.scoped(solveOnce(buckStage, { command: ['sh', '-c', script] }));

      const [processIdentifier = '', sessionFolder = ''] = readFileSync(record, 'utf8').split('\n');

      expect(isProcessAlive(Number(processIdentifier))).toBe(false);
      expect(existsSync(sessionFolder)).toBe(false);
    }),
  );

  it.live('closes a simulation whose bridge ignores SIGTERM within the stop limit', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `echo $$ > '${record}'; trap "" TERM; exec '${bridgePath}'`;
      const started = performance.now();

      yield* Effect.scoped(solveOnce(buckStage, { command: ['sh', '-c', script] }));

      expect(performance.now() - started).toBeLessThan(stopLimitMillis);
      expect(isProcessAlive(Number(readFileSync(record, 'utf8')))).toBe(false);
    }),
  );

  it.live('stops the bridge after a malformed frame and starts a new one for the next solve', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const simulation = yield* buildSimulation({ command: fakeBridge(folder, 'malformed') });
      const first = yield* Effect.flip(simulation.solve(buckStage));
      const [firstBridge = 0] = readProcessIdentifiers(folder);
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
      expect(readProcessIdentifiers(folder)).toHaveLength(2);
    }),
  );

  it.live('starts a new bridge for the solve after a malformed frame between solves', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedWhileIdle');
      const simulation = yield* buildSimulation({ command });

      yield* Effect.flip(simulation.solve(buckStage));
      yield* Effect.sleep('300 millis');

      const [firstBridge = 0] = readProcessIdentifiers(folder);

      yield* Effect.flip(simulation.solve(buckStage));

      expect(yield* hasExited(firstBridge)).toBe(true);
      expect(readProcessIdentifiers(folder)).toHaveLength(2);
      const versionRequests = readRequests(folder).filter((line) => line === 'command version -s');

      expect(versionRequests).toHaveLength(2);
    }),
  );

  it.live('starts a new bridge for the solve after the bridge exits between solves', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const simulation = yield* buildSimulation({ command: fakeBridge(folder, 'exitWhileIdle') });

      yield* Effect.flip(simulation.solve(buckStage));
      yield* Effect.sleep('300 millis');

      const second = yield* Effect.flip(simulation.solve(buckStage));

      expect(second._tag).toBe('OperatingPointFailed');
      expect(readProcessIdentifiers(folder)).toHaveLength(2);
    }),
  );

  it.effect('reads the vectors of each solve in one request', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const simulation = yield* buildSimulation({ command: fakeBridge(folder, 'quiet') });

      const countVectorRequests = () =>
        readRequests(folder).filter((line) => line === 'vectors').length;

      yield* Effect.flip(simulation.solve(buckStage));
      const afterLoad = countVectorRequests();
      yield* Effect.flip(simulation.solve(shortedBuckStage));
      const afterAlter = countVectorRequests();

      expect([afterLoad, afterAlter]).toEqual([1, 2]);
    }),
  );

  it.effect('reads each note of an output frame that holds several lines', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;

      const error = yield* Effect.flip(
        solveOnce(buckStage, { command: fakeBridge(folder, 'multiLineNotes') }),
      );

      expect(error._tag === 'OperatingPointFailed' && error.notes).toEqual([
        { _tag: 'singularMatrix', node: 'rail' },
        { _tag: 'convergenceAid', aid: 'trueGmin' },
      ]);
    }),
  );

  it.effect('keeps the bridge after a solve that does not converge', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const simulation = yield* buildSimulation({ command: fakeBridge(folder, 'quiet') });

      const first = yield* Effect.flip(simulation.solve(buckStage));
      const second = yield* Effect.flip(simulation.solve(buckStage));

      expect([first._tag, second._tag]).toEqual(['OperatingPointFailed', 'OperatingPointFailed']);
      expect(readProcessIdentifiers(folder)).toHaveLength(1);
      expect(readRequests(folder)).toContain('command reset');
    }),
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

        const error = yield* Effect.flip(
          solveOnce(buckStage, { command: fakeBridge(folder, mode) }),
        );

        const [bridge = 0] = readProcessIdentifiers(folder);

        expect(error).toMatchObject({ _tag: 'SimulationUnavailable', cause: { _tag: cause } });
        expect(yield* hasExited(bridge)).toBe(true);
      }),
  );

  it.live('reports a malformed reply as a protocol error when the bridge is slow to stop', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedIgnoringTerm');
      const error = yield* Effect.flip(solveOnce(buckStage, { command, timeout: '300 millis' }));

      expect(error).toMatchObject({
        _tag: 'SimulationUnavailable',
        cause: { _tag: 'EngineProtocolError' },
      });
    }),
  );

  it.effect('removes the folder of each failed start while the simulation stays open', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const root = yield* temporaryRoot('secondbench-engine-test-root-');
      const simulation = yield* buildSimulation({ command: fakeBridge(folder, 'unknownVersion') });

      yield* Effect.flip(simulation.solve(buckStage));
      yield* Effect.flip(simulation.solve(buckStage));

      expect(sessionFolders(root)).toEqual([]);
    }),
  );

  it.effect('fails a solve whose voltage is not finite', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'nonFiniteVoltage');
      const error = yield* Effect.flip(solveOnce(buckStage, { command }));

      expect(error._tag).toBe('OperatingPointFailed');
    }),
  );
});
