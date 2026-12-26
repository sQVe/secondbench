import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Cause, Effect, Fiber, FileSystem, Layer, Logger, Schema } from 'effect';
import { TestClock } from 'effect/testing';

import { Bench } from '../../src/core/api.ts';
import type { Action, PlayerBench } from '../../src/core/api.ts';
import { boardFace, boardSchema } from '../../src/core/board.ts';
import type { Part } from '../../src/core/board.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { Simulation, SimulationUnavailable } from '../../src/core/simulation.ts';
import type { Solution } from '../../src/core/simulation.ts';
import { localSimulation } from '../../tests/simulation.ts';
import { benchSessions } from './bench.ts';
import type { BenchOptions } from './bench.ts';
import { readBoardPack } from './packs.ts';

type FailingCase = readonly [string, Effect.Effect<Solution, SimulationUnavailable>, string];

const caseId = 'ap3012k/no-5v';
const otherCaseId = 'ap3012k/no-5v-2';

const benchWith = (options: Partial<BenchOptions<never>> = {}) =>
  benchSessions({
    simulation: localSimulation,
    ...options,
  }).pipe(Layer.provide(NodeServices.layer));

const boardText = Schema.fromJsonString(boardSchema);

const openCopper = (part: Part): Part => {
  const [open, kept] = [true, false].map((isOpen) =>
    part.pads.filter((pad) => (pad.number === '5') === isOpen),
  );

  const copperOnly = open?.map((pad) => Object.assign({}, pad, { exposed: pad.outline }));

  return part.reference === 'J3' && copperOnly ? { ...part, pads: kept ?? [], copperOnly } : part;
};

/** The real board packs, except that pad 5 of J3 is copper without solder in an open spot of the mask. */
const packsWithOpenCopper = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(FileSystem.FileSystem, (files) => ({
    ...files,
    readFileString: Effect.fnUntraced(function* (path: string) {
      const text = yield* files.readFileString(path);

      if (!path.endsWith('ap3012k/board.json')) {
        return text;
      }

      const board = yield* Schema.decodeEffect(boardText)(text).pipe(Effect.orDie);
      const back = { ...board.back, parts: board.back.parts.map(openCopper) };
      const changed = { ...board, parts: board.parts.map(openCopper), back };

      return yield* Schema.encodeEffect(boardText)(changed).pipe(Effect.orDie);
    }),
  })),
);

const benchWithOpenCopper = benchSessions({ simulation: localSimulation }).pipe(
  Layer.provide(packsWithOpenCopper),
  Layer.provide(NodeServices.layer),
);

/** Open the case and return a way to send each action under a new ID. */
const openBench = Effect.fnUntraced(function* () {
  const bench = yield* Bench;
  const opened = yield* bench.openCase(caseId);
  const { board, wiring } = yield* readBoardPack('ap3012k');
  const parts = [false, true].flatMap((back) => boardFace(board, back).parts);
  let count = 0;

  const send = (action: Action) => {
    count += 1;

    return bench.send(opened.session, { id: `command-${count}`, action });
  };

  const padOf = (reference: string, number: string) =>
    parts.find((part) => part.reference === reference)?.pads.find((pad) => pad.number === number)
      ?.id ?? 'missing';

  const place = (lead: 'red' | 'black', reference: string, number: string) =>
    send({ _tag: 'placeLead', lead, pad: padOf(reference, number) });

  const replace = Effect.fnUntraced(function* (part: string) {
    yield* send({ _tag: 'switchPower', on: false });
    yield* send({ _tag: 'removePart', part });
    yield* send({ _tag: 'fitPart', part });

    return yield* send({ _tag: 'switchPower', on: true });
  });

  return { ...opened, service: bench, send, place, replace, parts: Object.keys(wiring.parts) };
}, Effect.provide(NodeServices.layer));

const voltsOf = ({ reading }: PlayerBench) =>
  reading?._tag === 'volts' ? (reading.volts ?? Number.NaN) : Number.NaN;

const ohmsOf = ({ reading }: PlayerBench) =>
  reading?._tag === 'ohms' ? reading.ohms : 'no reading in ohms';

const finish: Action = { _tag: 'finish' };
const powerOn: Action = { _tag: 'switchPower', on: true };
const powerOff: Action = { _tag: 'switchPower', on: false };
const ohmsMode: Action = { _tag: 'setMeter', mode: 'ohms' };
const voltsMode: Action = { _tag: 'setMeter', mode: 'volts' };

/** The real simulation, except that the first circuit gets this answer. */
const failingOnce = (first: Effect.Effect<Solution, SimulationUnavailable>) =>
  Layer.effect(
    Simulation,
    Effect.map(Simulation, ({ solve }) => {
      const answers = [first];

      return { solve: (circuit: Circuit) => answers.pop() ?? solve(circuit) };
    }),
  ).pipe(Layer.provide(localSimulation));

describe('a repair', () => {
  it.effect('goes from the complaint to a proven repair', () =>
    Effect.gen(function* () {
      const { bench, send, place, replace } = yield* openBench();

      expect(bench).toMatchObject({ isPowered: false, sequence: 0, reading: null, finish: null });

      yield* send(powerOn);
      yield* place('black', 'J3', '1');

      expect(voltsOf(yield* place('red', 'J3', '5'))).toBeCloseTo(2.83, 1);

      const repaired = yield* replace('L1');

      expect(voltsOf(repaired)).toBeCloseTo(5.04, 1);
      expect(repaired.fittedParts).toEqual(['L1']);

      const done = yield* send(finish);

      expect(done.finish).toEqual({ _tag: 'repaired' });
      expect(yield* Effect.flip(send(powerOn))).toMatchObject({ reason: 'finished' });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('is not proven by a new part in the wrong place', () =>
    Effect.gen(function* () {
      const { send, place, replace } = yield* openBench();

      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');

      expect(voltsOf(yield* replace('D2'))).toBeCloseTo(2.83, 1);

      expect((yield* send(finish)).finish).toMatchObject({
        _tag: 'needsEvidence',
        readings: [
          { shortfalls: ['powerOff', 'beforeRework'] },
          { shortfalls: ['powerOff', 'beforeRework'] },
          { shortfalls: ['powerOff', 'beforeRework'] },
          { shortfalls: ['powerOff'] },
          { shortfalls: ['outsideGoal'] },
        ],
      });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('fails while a part that the output does not need is missing', () =>
    Effect.gen(function* () {
      const { send, place, replace } = yield* openBench();

      yield* send({ _tag: 'removePart', part: 'R3' });
      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');
      yield* replace('L1');

      expect((yield* send(finish)).finish).toEqual({ _tag: 'boardFails' });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('gives a reading with any one part removed', () =>
    Effect.gen(function* () {
      const { send, place, parts } = yield* openBench();

      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');

      for (const part of parts) {
        yield* send({ _tag: 'switchPower', on: false });
        yield* send({ _tag: 'removePart', part });

        expect(voltsOf(yield* send(powerOn)), part).toBeGreaterThanOrEqual(0);

        yield* send({ _tag: 'switchPower', on: false });
        yield* send({ _tag: 'fitPart', part });
      }
    }).pipe(Effect.provide(benchWith())),
  );
});

describe('the meter', () => {
  it.effect('reads zero across a solder bridge that nothing holds at a voltage', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      for (const part of ['D2', 'R1', 'R7', 'R8']) {
        yield* send({ _tag: 'removePart', part });
      }

      yield* send(powerOn);
      yield* place('black', 'JP3', '1');

      expect((yield* place('red', 'JP3', '2')).reading).toEqual({ _tag: 'volts', volts: 0 });
      expect((yield* place('red', 'J3', '1')).reading).toEqual({ _tag: 'volts', volts: null });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('reads zero on one pad, without power, and nothing on floating metal', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      yield* place('black', 'J3', '5');

      expect((yield* place('red', 'J3', '2')).reading).toEqual({ _tag: 'volts', volts: 0 });

      yield* send(powerOn);

      expect((yield* place('red', 'J3', '5')).reading).toEqual({ _tag: 'volts', volts: 0 });
      expect((yield* place('red', 'J1', 'NC1')).reading).toEqual({ _tag: 'volts', volts: null });
      expect((yield* place('black', 'J1', 'NC1')).reading).toEqual({ _tag: 'volts', volts: 0 });
      expect((yield* send({ _tag: 'placeLead', lead: 'red', pad: null })).reading).toBeNull();
    }).pipe(Effect.provide(benchWith())),
  );
});

describe('the meter in ohms', () => {
  it.effect('finds the open coil with either lead on either end, and the new one', () =>
    Effect.gen(function* () {
      const { bench, send, place } = yield* openBench();

      expect(bench.meterMode).toBe('volts');
      expect((yield* send(ohmsMode)).meterMode).toBe('ohms');

      yield* place('black', 'L1', '2');

      expect(ohmsOf(yield* place('red', 'L1', '1'))).toBeGreaterThan(1e4);

      yield* place('black', 'L1', '1');

      expect(ohmsOf(yield* place('red', 'L1', '2'))).toBeGreaterThan(1e4);

      yield* send({ _tag: 'removePart', part: 'L1' });

      expect(ohmsOf(yield* send({ _tag: 'fitPart', part: 'L1' }))).toBe(0.5);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('has no valid reading under power and leaves the power alone', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      yield* send(powerOn);
      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');

      const powered = yield* send(ohmsMode);

      expect(powered).toMatchObject({ isPowered: true, reading: { _tag: 'ohms', ohms: null } });
      expect(ohmsOf(yield* place('red', 'J3', '1'))).toBeNull();

      const unpowered = yield* send(powerOff);

      expect(ohmsOf(unpowered)).toBe(0);

      yield* send(powerOn);
      yield* place('red', 'J3', '5');

      expect(voltsOf(yield* send(voltsMode))).toBeCloseTo(2.83, 1);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('reads zero on one net and open where nothing joins the leads', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      yield* send(ohmsMode);
      yield* place('black', 'J3', '1');

      expect(ohmsOf(yield* place('red', 'J3', '1'))).toBe(0);
      expect(ohmsOf(yield* place('red', 'J1', '1'))).toBe(0);
      expect(ohmsOf(yield* place('red', 'J1', 'NC1'))).toBe('open');
      expect(ohmsOf(yield* place('black', 'J2', 'NC1'))).toBe('open');

      yield* place('black', 'JP3', '1');

      expect(ohmsOf(yield* place('red', 'JP3', '2'))).toBe(0);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('reads a faulty part exactly as an empty place', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      const pads = [
        ['J3', '1'],
        ['J3', '2'],
        ['J3', '5'],
        ['L1', '2'],
      ] as const;

      const readAll = Effect.fnUntraced(function* () {
        const readings: unknown[] = [];

        for (const [blackPart, blackPin] of pads) {
          yield* place('black', blackPart, blackPin);

          for (const [redPart, redPin] of pads) {
            readings.push(ohmsOf(yield* place('red', redPart, redPin)));
          }
        }

        return readings;
      });

      yield* send(ohmsMode);

      const faulty = yield* readAll();

      yield* send({ _tag: 'removePart', part: 'L1' });

      expect(yield* readAll()).toEqual(faulty);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('never proves the repair', () =>
    Effect.gen(function* () {
      const { send, place, replace } = yield* openBench();

      yield* replace('L1');
      yield* send(ohmsMode);
      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');
      yield* send(powerOff);

      const { finish: outcome } = yield* send(finish);

      expect(outcome).toMatchObject({
        _tag: 'needsEvidence',
        readings: [{ shortfalls: ['notVolts'] }, { shortfalls: ['notVolts', 'powerOff'] }],
      });

      yield* send(powerOn);
      yield* send(voltsMode);

      expect((yield* send(finish)).finish).toEqual({ _tag: 'repaired' });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('gives a reading with any one part removed', () =>
    Effect.gen(function* () {
      const { send, place, parts } = yield* openBench();

      yield* send(ohmsMode);
      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');

      for (const part of parts) {
        const ohms = ohmsOf(yield* send({ _tag: 'removePart', part }));

        const size = ohms === 'open' ? Infinity : ohms;

        expect(size, part).toBeGreaterThan(1e4);

        yield* send({ _tag: 'fitPart', part });
      }
    }).pipe(Effect.provide(benchWith())),
  );
});

describe('a lead', () => {
  it.effect('can touch copper that only the mask leaves open', () =>
    Effect.gen(function* () {
      const { send, place } = yield* openBench();

      yield* send(powerOn);
      yield* place('black', 'J3', '1');

      expect(voltsOf(yield* place('red', 'J3', '5'))).toBeCloseTo(2.83, 1);
    }).pipe(Effect.provide(benchWithOpenCopper)),
  );
});

describe('a command', () => {
  it.effect('that repeats an ID gets the first answer and changes nothing', () =>
    Effect.gen(function* () {
      const { session, service } = yield* openBench();
      const first = yield* service.send(session, { id: 'same', action: powerOn });
      const off = { _tag: 'switchPower', on: false } as const;

      yield* service.send(session, { id: 'later', action: off });

      expect(yield* service.send(session, { id: 'same', action: powerOn })).toEqual(first);
      expect(yield* service.resume(session)).toMatchObject({ isPowered: false, sequence: 2 });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('that repeats a refused ID is refused again', () =>
    Effect.gen(function* () {
      const { session, service } = yield* openBench();
      const remove = { _tag: 'removePart', part: 'L1' } as const;
      const refused = { id: 'refused', action: remove };

      yield* service.send(session, { id: 'on', action: powerOn });

      const first = yield* Effect.flip(service.send(session, refused));

      yield* service.send(session, { id: 'off', action: { _tag: 'switchPower', on: false } });

      expect(yield* Effect.flip(service.send(session, refused))).toEqual(first);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('sent many times at once is applied once', () =>
    Effect.gen(function* () {
      const { session, service, place } = yield* openBench();

      yield* place('black', 'J3', '1');
      yield* place('red', 'J3', '5');

      const command = { id: 'same', action: powerOn };
      const copies = Array.from({ length: 5 }, () => service.send(session, command));
      const answers = yield* Effect.all(copies, { concurrency: 'unbounded' });

      expect(new Set(answers.map((bench) => bench.sequence))).toEqual(new Set([3]));
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('that is cut off changes nothing and can run again', () =>
    Effect.gen(function* () {
      const { session, service, place } = yield* openBench();

      yield* place('black', 'J3', '1');

      const before = yield* place('red', 'J3', '5');
      const command = { id: 'power', action: powerOn };

      const sending = yield* Effect.forkChild(service.send(session, command), {
        startImmediately: true,
      });

      yield* Fiber.interrupt(sending);

      expect(yield* service.resume(session)).toEqual(before);
      expect(voltsOf(yield* service.send(session, command))).toBeCloseTo(2.83, 1);
    }).pipe(Effect.provide(benchWith({ simulation: failingOnce(Effect.never) }))),
  );

  it.effect('is refused past the limit of the session', () =>
    Effect.gen(function* () {
      const { send } = yield* openBench();

      yield* send(powerOn);

      expect(yield* Effect.flip(send(powerOn))).toMatchObject({ reason: 'tooManyCommands' });
    }).pipe(Effect.provide(benchWith({ maximumCommands: 1 }))),
  );
});

describe('a session', () => {
  it.effect('needs a known case', () =>
    Effect.gen(function* () {
      const bench = yield* Bench;

      expect(yield* Effect.flip(bench.openCase('ap3012k/none'))).toMatchObject({
        _tag: 'CaseMissing',
      });
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('keeps its bench apart from the others', () =>
    Effect.gen(function* () {
      const first = yield* openBench();
      const second = yield* openBench();

      yield* first.send(powerOn);

      expect((yield* second.service.resume(second.session)).isPowered).toBe(false);
    }).pipe(Effect.provide(benchWith())),
  );

  it.effect('stops its simulation when it ends', () => {
    let running = 0;

    const count = (change: number) =>
      Effect.sync(() => {
        running += change;
      });

    const counting = Effect.acquireRelease(count(1), () => count(-1));
    const simulation = Layer.effectDiscard(counting).pipe(Layer.provideMerge(localSimulation));

    return Effect.gen(function* () {
      yield* openBench();
      yield* openBench();

      expect(running).toBe(2);

      yield* TestClock.adjust('32 minutes');

      expect(running).toBe(0);
    }).pipe(Effect.provide(benchWith({ simulation })));
  });

  it.effect('makes room for another only after half an hour without use', () =>
    Effect.gen(function* () {
      const { session, service } = yield* openBench();

      yield* TestClock.adjust('20 minutes');
      yield* service.resume(session);
      yield* TestClock.adjust('20 minutes');

      expect(yield* Effect.flip(service.openCase(caseId))).toMatchObject({ _tag: 'BenchesFull' });

      yield* TestClock.adjust('12 minutes');

      expect(yield* Effect.flip(service.resume(session))).toMatchObject({
        _tag: 'SessionMissing',
      });

      yield* service.openCase(caseId);
    }).pipe(Effect.provide(benchWith({ maximumSessions: 1 }))),
  );

  it.effect('stays open for a repeated opening of the same case', () =>
    Effect.gen(function* () {
      const service = yield* Bench;
      const { session } = yield* service.openCase(caseId, 'one');

      yield* TestClock.adjust('20 minutes');
      expect(yield* service.openCase(caseId, 'one')).toMatchObject({ session });
      yield* TestClock.adjust('20 minutes');

      expect(yield* service.resume(session)).toMatchObject({ caseId });

      const other = yield* service.openCase(otherCaseId, 'one');

      expect(other.bench.caseId).toBe(otherCaseId);
      expect(other.session).not.toBe(session);
    }).pipe(Effect.provide(benchWith({}))),
  );
});

describe('a simulation that fails', () => {
  it.effect.each<FailingCase>([
    [
      'failure',
      Effect.fail(new SimulationUnavailable({ diagnostics: 'l1 is open', cause: 'l1 is open' })),
      'l1 is open',
    ],
    ['defect', Effect.die(new Error('l1 is open')), 'l1 is open'],
    [
      'singular matrix',
      Effect.succeed({
        nodeVolts: new Map<string, number>(),
        notes: [{ _tag: 'singularMatrix', node: 'l1' }],
      }),
      'no single solution',
    ],
  ])('with a %s says nothing about it and lets the same command run again', ([, first, reason]) => {
    const logged: string[] = [];

    const logger = Logger.make(({ cause }) => {
      logged.push(Cause.pretty(cause));
    });

    return Effect.gen(function* () {
      const { session, service, place } = yield* openBench();

      yield* place('black', 'J3', '1');

      const before = yield* place('red', 'J3', '5');
      const command = { id: 'power', action: powerOn };
      const error = yield* Effect.flip(service.send(session, command));

      expect(JSON.stringify(error)).toBe('{"_tag":"BenchUnavailable"}');
      expect(yield* service.resume(session)).toEqual(before);
      expect(voltsOf(yield* service.send(session, command))).toBeCloseTo(2.83, 1);

      expect(logged.join(',')).toContain(reason);
    }).pipe(
      Effect.provide([benchWith({ simulation: failingOnce(first) }), Logger.layer([logger])]),
    );
  });
});
