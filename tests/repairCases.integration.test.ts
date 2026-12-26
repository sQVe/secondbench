import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';

import { benchSessions } from '../server/bench/bench.ts';
import { readAllCases, readPartModels } from '../server/bench/packs.ts';
import type { CasePack } from '../server/bench/packs.ts';
import { Bench } from '../src/core/api.ts';
import type { Action, PlayerBench } from '../src/core/api.ts';
import { boardFace } from '../src/core/board.ts';
import { boardCircuit } from '../src/core/library.ts';
import { readVoltmeter } from '../src/core/voltmeter.ts';
import { buildSimulation, localSimulation } from './simulation.ts';

/** A difference that any multimeter shows without doubt. */
const clearVolts = 0.1;

const giveaways =
  /\b(?:capacitor|chip|coil|converter|diode|enable|fault|feedback|inductor|open|pull-?up|resistor|short)\b/i;

// Vitest needs the shipped cases during collection to give each one its own test.
const reading = readAllCases().pipe(Effect.provide(NodeServices.layer));
const cases = Array.from((await Effect.runPromise(reading)).values());

const table = cases.map((pack) => ({ id: pack.id, pack }));

const benchLayer = benchSessions({ simulation: localSimulation }).pipe(
  Layer.provide(NodeServices.layer),
);

const padsOf = ({ board }: CasePack) => {
  const parts = [false, true].flatMap((back) => boardFace(board, back).parts);

  return parts.flatMap((part) => part.pads);
};

const partsOf = ({ wiring }: CasePack) => Object.keys(wiring.parts);

/** The first complaint of each board. */
const complaints = cases.map((pack) => [pack.folder, pack.repair.complaint] as const);
const sharedComplaints = new Map(complaints.toReversed());

const isFaulty = ({ repair }: CasePack, part: string) => repair.openParts.includes(part);

/** The parts that a message names. */
const namedParts = (pack: CasePack, message: unknown) => {
  const words = JSON.stringify(message).split(/[^A-Za-z\d]+/);

  return partsOf(pack).filter((part) => words.includes(part));
};

/** Open a case, put the leads on the goal and return a way to replace parts. */
const openCase = Effect.fnUntraced(function* (pack: CasePack) {
  const bench = yield* Bench;
  const { session, bench: opened } = yield* bench.openCase(pack.id);
  let count = 0;

  const send = (action: Action) => {
    count += 1;

    return bench.send(session, { id: `command-${count}`, action });
  };

  const place = (lead: 'red' | 'black', net: string) => {
    const pad = padsOf(pack).find((item) => item.net === net);

    return send({ _tag: 'placeLead', lead, pad: pad?.id ?? 'missing' });
  };

  const replace = Effect.fnUntraced(function* (part: string) {
    yield* send({ _tag: 'switchPower', on: false });
    yield* send({ _tag: 'removePart', part });
    yield* send({ _tag: 'fitPart', part });

    return yield* send({ _tag: 'switchPower', on: true });
  });

  yield* place('black', pack.repair.goal.ground);
  yield* place('red', pack.repair.goal.net);

  const powered = yield* send({ _tag: 'switchPower', on: true });

  return { opened, powered, replace, finish: send({ _tag: 'finish' }) };
});

const isAtGoal = ({ repair: { goal } }: CasePack, { reading: shown }: PlayerBench) => {
  const volts = shown?._tag === 'volts' ? shown.volts : null;

  return volts !== null && volts >= goal.minVolts && volts <= goal.maxVolts;
};

/** Read every net of the powered board against ground. */
const readNets = Effect.fnUntraced(function* (pack: CasePack, openParts: readonly string[]) {
  const { board, wiring, repair } = pack;
  const models = yield* readPartModels();
  const state = { supplyVolts: repair.supplyVolts, openParts: new Set(openParts) };
  const { circuit, nodeOf } = yield* boardCircuit(board, wiring, models, state);
  const simulation = yield* buildSimulation();
  const solution = yield* simulation.solve(circuit);
  const black = nodeOf(repair.goal.ground) ?? '';
  const nets = padsOf(pack).map((pad) => pad.net);

  return Array.from(new Set(nets)).map((net) =>
    readVoltmeter(solution, { red: nodeOf(net) ?? '', black }),
  );
});

describe('repair cases', () => {
  it('ship with at least one board', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(table)('$id has the same complaint as the other cases of its board', ({ pack }) => {
    expect(pack.repair.complaint).toBe(sharedComplaints.get(pack.folder));
  });

  it.effect.each(table)('$id goes from its complaint to a proven repair', ({ pack }) =>
    Effect.gen(function* () {
      const { powered, replace, finish } = yield* openCase(pack);

      expect(isAtGoal(pack, powered)).toBe(false);

      for (const part of pack.repair.openParts) {
        yield* replace(part);
      }

      expect((yield* finish).finish).toEqual({ _tag: 'repaired' });
    }).pipe(Effect.provide(benchLayer)),
  );

  it.effect.each(table)('$id stays broken with any wrong part replaced', ({ pack }) =>
    Effect.gen(function* () {
      const wrongParts = partsOf(pack).filter((part) => !isFaulty(pack, part));

      expect(wrongParts.length).toBeGreaterThan(0);

      for (const part of wrongParts) {
        const { replace, finish } = yield* openCase(pack);

        expect(isAtGoal(pack, yield* replace(part)), part).toBe(false);
        expect((yield* finish).finish, part).toMatchObject({ _tag: 'needsEvidence' });
      }
    }).pipe(Effect.provide(benchLayer)),
  );

  it.effect.each(table)('$id shows the browser no part but the one replaced', ({ pack }) =>
    Effect.gen(function* () {
      const { opened, powered, replace, finish } = yield* openCase(pack);
      const wrongPart = partsOf(pack).find((part) => !isFaulty(pack, part)) ?? 'missing';

      expect(namedParts(pack, [opened, powered])).toEqual([]);
      expect(`${opened.caseId} ${opened.title} ${opened.complaint}`).not.toMatch(giveaways);
      expect(namedParts(pack, [yield* replace(wrongPart), yield* finish])).toEqual([wrongPart]);
    }).pipe(Effect.provide(benchLayer)),
  );

  it.effect.each(table)('$id reads unlike a board with any other part open', ({ pack }) =>
    Effect.gen(function* () {
      const faulty = yield* readNets(pack, pack.repair.openParts);
      const others = partsOf(pack).filter((part) => !isFaulty(pack, part));
      const lookalikes: string[] = [];

      for (const part of others) {
        const volts = yield* readNets(pack, [part]);

        const isTold = volts.some(
          (value, index) =>
            value !== undefined && Math.abs(value - (faulty[index] ?? value)) > clearVolts,
        );

        if (!isTold) {
          lookalikes.push(part);
        }
      }

      expect(lookalikes).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
