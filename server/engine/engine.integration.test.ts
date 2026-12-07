import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Fiber, Layer } from 'effect';

import { parseCircuit } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { buckSetpointVolts, buckStage } from '../../tests/buckStage.ts';
import { Engine, ngspiceEngine } from './engine.ts';
import type { EngineOptions } from './engine.ts';

type FakeBridgeMode =
  | 'malformed'
  | 'malformedIgnoringTerm'
  | 'malformedWhileIdle'
  | 'truncated'
  | 'nonFiniteVoltage'
  | 'failedCommand'
  | 'unknownVersion';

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

const buildEngine = (options: EngineOptions = {}) => {
  const engineLayer = ngspiceEngine(options).pipe(Layer.provide(NodeServices.layer));

  return Layer.build(engineLayer).pipe(Effect.map((services) => Context.get(services, Engine)));
};

const openSession = (circuit: Circuit, options: EngineOptions = {}) =>
  buildEngine(options).pipe(Effect.flatMap((engine) => engine.openSession(circuit)));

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

// A stand-in bridge that records its process ID and every request line, and answers each request
// with the frames its mode names.
const fakeBridgeSource = `
const { appendFileSync, writeFileSync } = require('node:fs');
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
const done = () => frame(4, Buffer.from([0, 0, 0, 0]));
let requests = 0;
writeFileSync(folder + '/pid', String(process.pid));
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  appendFileSync(folder + '/requests', line + '\\n');
  requests += 1;
  if (mode !== 'unknownVersion' && line === 'command version -s') {
    frame(1, Buffer.from('stdout ** ngspice-47 shared library\\nstdout ** Creation Date: today'));
  }
  if (mode.startsWith('malformed') && requests > 2) {
    frame(9, Buffer.alloc(0));
    return;
  }
  if (mode === 'truncated' && requests > 2) {
    process.stdout.write(Buffer.from([4, 0]), () => process.exit(0));
    return;
  }
  if (mode === 'nonFiniteVoltage' && line.startsWith('vector ')) {
    const payload = Buffer.alloc(12);
    payload.writeUInt32LE(1, 0);
    payload.writeDoubleLE(Number.NaN, 4);
    frame(2, payload);
  }
  if (mode === 'failedCommand' && line.startsWith('command source')) {
    frame(4, Buffer.from([1, 0, 0, 0]));
    return;
  }
  done();
  if (mode === 'malformedWhileIdle' && requests === 2) {
    setTimeout(() => frame(9, Buffer.alloc(0)), 50);
  }
});
`;

const fakeBridge = (folder: string, mode: FakeBridgeMode) => {
  const script = join(folder, 'fakeBridge.cjs');

  writeFileSync(script, fakeBridgeSource);

  return [process.execPath, script, mode, folder] as const;
};

const readRequests = (folder: string): readonly string[] =>
  readFileSync(join(folder, 'requests'), 'utf8').trim().split('\n');

const readProcessIdentifier = (folder: string): number =>
  Number(readFileSync(join(folder, 'pid'), 'utf8'));

const openStubbornSession = (script: string) =>
  openSession(buckStage, { command: ['sh', '-c', script] });

const waitAttempts = 50;

const waitFor = <A>(read: () => A | undefined) =>
  Effect.gen(function* () {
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
    Effect.flatMap((processIdentifier) =>
      processIdentifier === undefined
        ? Effect.die(new Error(`The stand-in bridge never wrote ${record}.`))
        : Effect.succeed(processIdentifier),
    ),
  );

const isNearSetpoint = (volts: number | undefined): boolean =>
  volts !== undefined && Math.abs(volts - buckSetpointVolts) / buckSetpointVolts < 0.01;

const yieldTimes = (count: number) =>
  Effect.forEach(Array.from({ length: count }), () => Effect.yieldNow);

const stopLimitMillis = 2500;

const shortedLoadOhms = 0.05;

const shortedRailLimitVolts = 0.2;

const delays = Array.from({ length: 40 }, (_, index) => index);

describe('ngspice engine', () => {
  it.effect('solves the rail of a loaded buck stage within 1% of its setpoint', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const voltages = yield* session.solveOperatingPoint(['rail_sense', 'input']);

      expect(isNearSetpoint(voltages.get('rail_sense'))).toBe(true);
      expect(voltages.get('input')).toBeCloseTo(12, 9);
    }),
  );

  it.effect.each([
    ['before', false],
    ['after', true],
  ] as const)(
    'reads a shorted rail near 0 V after a resistance change %s the first solve',
    ([, solvesFirst]) =>
      Effect.gen(function* () {
        const session = yield* openSession(buckStage);

        if (solvesFirst) {
          yield* session.solveOperatingPoint(['rail_sense']);
        }

        yield* session.setResistance('load', shortedLoadOhms);

        const shorted = yield* session.solveOperatingPoint(['rail_sense']);

        expect(shorted.get('rail_sense')).toBeGreaterThan(0);
        expect(shorted.get('rail_sense')).toBeLessThan(shortedRailLimitVolts);
      }),
  );

  it.effect('records the ngspice build as the engine version', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);

      expect(session.engineVersion).toMatch(/^ngspice-\d+/);
    }),
  );

  it.effect.each(['rail', 'ground'])(
    'fails a solve of %s that does not converge with OperatingPointFailed',
    (node) =>
      Effect.gen(function* () {
        const session = yield* openSession(fightingSources);
        const error = yield* Effect.flip(session.solveOperatingPoint([node]));

        expect(error._tag).toBe('OperatingPointFailed');
      }),
  );

  it.effect(
    'refuses a resistance change on an element that is not a resistor and keeps the circuit',
    () =>
      Effect.gen(function* () {
        const session = yield* openSession(buckStage);
        const before = yield* session.solveOperatingPoint(['rail_sense']);
        const error = yield* Effect.flip(session.setResistance('decoupling', 0.05));
        const after = yield* session.solveOperatingPoint(['rail_sense']);

        expect(error).toMatchObject({ _tag: 'UnknownResistor', name: 'decoupling' });
        expect(after.get('rail_sense')).toBe(before.get('rail_sense'));
      }),
  );

  it.effect('refuses a solve for a node the circuit does not have and keeps the session', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail_sense', 'missing']));
      const after = yield* session.solveOperatingPoint(['rail_sense']);

      expect(error).toMatchObject({ _tag: 'UnknownNode', node: 'missing' });
      expect(isNearSetpoint(after.get('rail_sense'))).toBe(true);
    }),
  );

  it.effect('fails with EngineExited when the engine process ends', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(openSession(buckStage, { command: ['true'] }));

      expect(error._tag).toBe('EngineExited');
    }),
  );

  it.live('fails with EngineTimeout when the engine does not answer in time', () =>
    Effect.gen(function* () {
      const options: EngineOptions = { command: ['sleep', '5'], timeout: '200 millis' };
      const error = yield* Effect.flip(openSession(buckStage, options));

      expect(error._tag).toBe('EngineTimeout');
    }),
  );

  it.live('stops a bridge that ignores SIGTERM when its request is interrupted', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `trap "" TERM; echo $$ > '${record}.partial'; mv '${record}.partial' '${record}'; exec sleep 30`;
      const opening = yield* Effect.forkChild(openStubbornSession(script));
      const processIdentifier = yield* waitForRecordedProcess(record);
      const started = performance.now();

      yield* Fiber.interrupt(opening);

      expect(performance.now() - started).toBeLessThan(stopLimitMillis);
      expect(isProcessAlive(processIdentifier)).toBe(false);
    }),
  );

  it.effect('keeps concurrent solves on one session apart', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const outcomes: string[] = [];

      for (const delay of delays) {
        const first = yield* Effect.forkChild(session.solveOperatingPoint(['rail_sense']));

        yield* yieldTimes(delay);

        const second = yield* Effect.forkChild(session.solveOperatingPoint(['rail_sense']));
        const results = yield* Effect.all([Fiber.join(first), Fiber.join(second)]);
        const allNear = results.every((voltages) => isNearSetpoint(voltages.get('rail_sense')));

        const outcome = allNear ? 'near' : `off at delay ${delay}`;

        outcomes.push(outcome);
      }

      expect(outcomes.filter((outcome) => outcome !== 'near')).toEqual([]);
    }),
  );

  it.effect('never answers a later request with the reply of an interrupted one', () =>
    Effect.gen(function* () {
      const wrongOutcomes: string[] = [];

      for (const delay of delays) {
        const session = yield* openSession(buckStage);
        const solving = yield* Effect.forkChild(session.solveOperatingPoint(['rail_sense']));

        yield* yieldTimes(delay);
        yield* Fiber.interrupt(solving);

        const altered = yield* Effect.result(session.setResistance('load', shortedLoadOhms));
        const solved = yield* Effect.result(session.solveOperatingPoint(['rail_sense']));

        const shortedRail =
          solved._tag === 'Success' ? solved.success.get('rail_sense') : undefined;

        const isShorted = shortedRail !== undefined && shortedRail < shortedRailLimitVolts;
        const isCorrect = altered._tag === 'Success' && isShorted;

        const isAlterEnded = altered._tag === 'Failure' && altered.failure._tag === 'EngineExited';
        const isSolveEnded = solved._tag === 'Failure' && solved.failure._tag === 'EngineExited';
        const isEnded = isAlterEnded && isSolveEnded;

        if (!isCorrect && !isEnded) {
          wrongOutcomes.push(`delay ${delay}`);
        }
      }

      expect(wrongOutcomes).toEqual([]);
    }),
  );

  it.effect('answers a node requested twice once', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const voltages = yield* session.solveOperatingPoint(['rail_sense', 'rail_sense']);

      expect([...voltages.keys()]).toEqual(['rail_sense']);
      expect(isNearSetpoint(voltages.get('rail_sense'))).toBe(true);
    }),
  );

  it.effect('fails with EngineUnavailable when the bridge cannot start', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        openSession(buckStage, { command: ['/nonexistent/bridge'] }),
      );

      expect(error._tag).toBe('EngineUnavailable');
    }),
  );

  it.effect('opens a session when the temporary folder path has a space', () =>
    Effect.gen(function* () {
      const root = yield* temporaryRoot('secondbench space ');
      const session = yield* openSession(buckStage);
      const voltages = yield* session.solveOperatingPoint(['rail_sense']);

      expect(root).toContain(' ');
      expect(isNearSetpoint(voltages.get('rail_sense'))).toBe(true);
    }),
  );

  it.effect('stops the bridge and removes its folder when the session scope closes', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `printf '%s\\n%s' $$ "$PWD" > '${record}'; exec '${bridgePath}'`;
      const engine = yield* buildEngine({ command: ['sh', '-c', script] });

      yield* Effect.scoped(engine.openSession(buckStage));

      const [processIdentifier = '', sessionFolder = ''] = readFileSync(record, 'utf8').split('\n');

      expect(isProcessAlive(Number(processIdentifier))).toBe(false);
      expect(existsSync(sessionFolder)).toBe(false);
    }),
  );

  it.live('closes a session whose bridge ignores SIGTERM within the stop limit', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const record = join(folder, 'bridge');
      const script = `echo $$ > '${record}'; trap "" TERM; exec '${bridgePath}'`;
      const engine = yield* buildEngine({ command: ['sh', '-c', script] });
      const started = performance.now();

      yield* Effect.scoped(engine.openSession(buckStage));

      expect(performance.now() - started).toBeLessThan(stopLimitMillis);
      expect(isProcessAlive(Number(readFileSync(record, 'utf8')))).toBe(false);
    }),
  );

  it.live('ends the session and stops the bridge after a malformed frame', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const session = yield* openSession(buckStage, { command: fakeBridge(folder, 'malformed') });
      const first = yield* Effect.flip(session.solveOperatingPoint(['rail_sense']));
      const sentBefore = readRequests(folder).length;
      const second = yield* Effect.flip(session.setResistance('load', shortedLoadOhms));

      expect(first._tag).toBe('EngineProtocolError');
      expect(second._tag).toBe('EngineExited');
      expect(readRequests(folder)).toHaveLength(sentBefore);
      expect(yield* hasExited(readProcessIdentifier(folder))).toBe(true);
    }),
  );

  it.effect('stops the bridge when it reports an unknown version', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'unknownVersion');
      const error = yield* Effect.flip(openSession(buckStage, { command }));

      expect(error._tag).toBe('EngineProtocolError');
      expect(isProcessAlive(readProcessIdentifier(folder))).toBe(false);
    }),
  );

  it.live('ends the session and stops the bridge after a malformed frame between requests', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedWhileIdle');
      const session = yield* openSession(buckStage, { command });

      yield* Effect.sleep('300 millis');

      const error = yield* Effect.flip(session.setResistance('load', shortedLoadOhms));

      expect(error._tag).toBe('EngineExited');
      expect(readRequests(folder)).toHaveLength(2);
      expect(yield* hasExited(readProcessIdentifier(folder))).toBe(true);
    }),
  );

  it.live('reports a malformed reply as a protocol error when the bridge is slow to stop', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'malformedIgnoringTerm');
      const session = yield* openSession(buckStage, { command, timeout: '300 millis' });
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail_sense']));

      expect(error._tag).toBe('EngineProtocolError');
    }),
  );

  it.effect('removes the folder of each failed open while the caller scope stays open', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const root = yield* temporaryRoot('secondbench-engine-test-root-');
      const engine = yield* buildEngine({ command: fakeBridge(folder, 'unknownVersion') });

      yield* Effect.flip(engine.openSession(buckStage));
      yield* Effect.flip(engine.openSession(buckStage));

      expect(sessionFolders(root)).toEqual([]);
    }),
  );

  it.effect('fails the open when the bridge reports a failed command', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'failedCommand');
      const error = yield* Effect.flip(openSession(buckStage, { command }));

      expect(error._tag).toBe('EngineCommandFailed');
      expect(isProcessAlive(readProcessIdentifier(folder))).toBe(false);
    }),
  );

  it.effect('reports a bridge that ends inside a frame as a protocol error', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const session = yield* openSession(buckStage, { command: fakeBridge(folder, 'truncated') });
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail_sense']));

      expect(error._tag).toBe('EngineProtocolError');
    }),
  );

  it.effect('fails a solve whose voltage is not finite', () =>
    Effect.gen(function* () {
      const folder = yield* scratchFolder;
      const command = fakeBridge(folder, 'nonFiniteVoltage');
      const session = yield* openSession(buckStage, { command });
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail_sense']));

      expect(error._tag).toBe('OperatingPointFailed');
    }),
  );
});
