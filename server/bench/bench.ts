import { randomUUID } from 'node:crypto';

import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  Result,
  Schedule,
  Scope,
  Semaphore,
} from 'effect';

import {
  Bench,
  BenchUnavailable,
  BenchesFull,
  CaseMissing,
  CommandRefused,
  SessionMissing,
} from '../../src/core/api.ts';
import type { Command, PlayerBench, Reading } from '../../src/core/api.ts';
import { boardFace, surfacePads } from '../../src/core/board.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { boardCircuit, unpoweredBoard } from '../../src/core/library.ts';
import type { PartModel } from '../../src/core/library.ts';
import { measureOhms } from '../../src/core/ohmmeter.ts';
import {
  boardStateOf,
  decide,
  foldSession,
  judgeBoard,
  judgeEvidence,
  projectSession,
} from '../../src/core/session.ts';
import type { BenchLimits, SessionEvent, SessionState } from '../../src/core/session.ts';
import { Simulation } from '../../src/core/simulation.ts';
import { readVoltmeter } from '../../src/core/voltmeter.ts';
import { readAllCases, readPartModels } from './packs.ts';
import type { CasePack, PackError, PackFiles } from './packs.ts';

export interface BenchOptions<Requirements> {
  /** Each session builds its own simulation, so one crash never reaches another session. */
  readonly simulation: Layer.Layer<Simulation, unknown, Requirements>;
  readonly maximumSessions?: number;
  readonly maximumCommands?: number;
}

type Answer = Effect.Effect<PlayerBench, CommandRefused>;

interface CaseBench {
  readonly pack: CasePack;
  readonly limits: BenchLimits;
  readonly padNets: ReadonlyMap<string, string>;
}

interface OpenSession extends CaseBench {
  readonly opening: string | undefined;
  readonly scope: Scope.Closeable;
  readonly simulation: Simulation['Service'];
  readonly lock: Semaphore.Semaphore;
  readonly answers: Map<string, Answer>;
  events: readonly SessionEvent[];
  sequence: number;
  usedAt: number;
}

interface PlacedLeads {
  readonly red: string;
  readonly black: string;
}

const idleMillis = 1_800_000;
const defaultSessions = 50;
const defaultCommands = 2000;
const displaySteps = 1000;

const caseBench = (pack: CasePack): CaseBench => {
  const parts = [false, true].flatMap((back) => boardFace(pack.board, back).parts);
  const pads = parts.flatMap(surfacePads);

  return {
    pack,
    padNets: new Map(pads.map((pad) => [pad.id, pad.net])),
    limits: {
      pads: new Set(pads.map((pad) => pad.id)),
      reworkableParts: new Set(Object.keys(pack.wiring.parts)),
    },
  };
};

// The meter shows millivolts. Adding zero turns a negative zero into zero.
const displayed = (volts: number): number => Math.round(volts * displaySteps) / displaySteps + 0;

const circuitOf = Effect.fn('Bench.circuitOf')(function* (
  { pack: { board, wiring, repair }, padNets }: CaseBench,
  models: ReadonlyMap<string, PartModel>,
  state: SessionState,
) {
  const { circuit, nodeOf } = yield* boardCircuit(
    board,
    wiring,
    models,
    boardStateOf(state, repair),
  );

  const goal = nodeOf(repair.goal.net);
  const ground = nodeOf(repair.goal.ground);

  if (goal === undefined || ground === undefined) {
    return yield* Effect.die(new Error('The layout has no net for the goal of the case.'));
  }

  return { circuit, goal, ground, nodeOf: (pad: string) => nodeOf(padNets.get(pad) ?? '') };
});

// ngspice still answers after a singular matrix, but with voltages that no board gives.
const solve = Effect.fn('Bench.solve')(function* ({ simulation }: OpenSession, circuit: Circuit) {
  const solution = yield* simulation.solve(circuit);

  if (solution.notes.some((note) => note._tag === 'singularMatrix')) {
    return yield* Effect.die(new Error('The circuit has no single solution.'));
  }

  return solution;
});

const readVolts = Effect.fn('Bench.readVolts')(function* (
  session: OpenSession,
  models: ReadonlyMap<string, PartModel>,
  state: SessionState,
  { red, black }: PlacedLeads,
) {
  // The models hold no charge, so every voltage is gone with the power.
  if (!state.isPowered || red === black) {
    return 0;
  }

  const { circuit, nodeOf } = yield* circuitOf(session, models, state);
  const leads = { red: nodeOf(red), black: nodeOf(black) };

  if (leads.red === undefined || leads.black === undefined) {
    return null;
  }

  if (leads.red === leads.black) {
    return 0;
  }

  const solution = yield* solve(session, circuit);
  const volts = readVoltmeter(solution, { red: leads.red, black: leads.black });

  return volts === undefined ? null : displayed(volts);
});

const readOhms = Effect.fn('Bench.readOhms')(function* (
  session: OpenSession,
  models: ReadonlyMap<string, PartModel>,
  state: SessionState,
  { red, black }: PlacedLeads,
) {
  // The supply drives its own current through the leads, so the meter's arithmetic means nothing.
  if (state.isPowered) {
    return null;
  }

  if (red === black) {
    return 0;
  }

  const { pack, padNets } = session;
  const redNet = padNets.get(red) ?? '';
  const blackNet = padNets.get(black) ?? '';

  // A pad without a net touches nothing else.
  if (redNet === '' || blackNet === '') {
    return 'open';
  }

  const { openParts } = boardStateOf(state, pack.repair);
  const board = yield* unpoweredBoard(pack.board, pack.wiring, models, openParts, blackNet);
  const redNode = board.nodeOf(redNet);

  return redNode === undefined
    ? 'open'
    : yield* measureOhms(board, redNode, (circuit) => solve(session, circuit));
});

/** Read the meter, or nothing while a lead is in the air. */
const measure = Effect.fn('Bench.measure')(function* (
  session: OpenSession,
  models: ReadonlyMap<string, PartModel>,
  state: SessionState,
) {
  const { red, black } = state.leads;

  if (red === null || black === null) {
    return [];
  }

  const leads = { red, black };

  const reading: Reading =
    state.meterMode === 'volts'
      ? { _tag: 'volts', volts: yield* readVolts(session, models, state, leads) }
      : { _tag: 'ohms', ohms: yield* readOhms(session, models, state, leads) };

  return [{ _tag: 'readingTaken', reading }] as const;
});

const checkFinish = Effect.fn('Bench.checkFinish')(function* (
  session: OpenSession,
  models: ReadonlyMap<string, PartModel>,
  state: SessionState,
) {
  const { repair } = session.pack;
  const powered = yield* circuitOf(session, models, { ...state, isPowered: true });
  const evidence = judgeEvidence(state, repair, powered, powered.nodeOf);

  if (evidence !== undefined) {
    return evidence;
  }

  const solution = yield* solve(session, powered.circuit);
  const volts = readVoltmeter(solution, { red: powered.goal, black: powered.ground });

  return judgeBoard(state, repair, volts);
});

const project = ({ pack, events, sequence }: OpenSession): PlayerBench =>
  projectSession(foldSession(events), pack.repair, {
    caseId: pack.id,
    board: pack.folder,
    sequence,
  });

const eventsOf = Effect.fn('Bench.eventsOf')(function* (
  session: OpenSession,
  models: ReadonlyMap<string, PartModel>,
  { action }: Command,
) {
  const state = foldSession(session.events);

  if (state.finish?._tag === 'repaired') {
    return yield* new CommandRefused({ reason: 'finished' });
  }

  if (action._tag === 'finish') {
    const outcome = yield* checkFinish(session, models, state);

    return [{ _tag: 'finishChecked', outcome }] as const;
  }

  const decided = decide(state, action, session.limits);

  if (Result.isFailure(decided)) {
    return yield* new CommandRefused({ reason: decided.failure });
  }

  const event = decided.success;
  const next = foldSession([...session.events, event]);

  return [event, ...(yield* measure(session, models, next))];
});

// A failure can name parts and nets, so its details stay in the server's log.
const hideFailure = <A, E>(
  effect: Effect.Effect<A, E | CommandRefused>,
): Effect.Effect<A, CommandRefused | BenchUnavailable> =>
  Effect.catchCause(effect, (cause): Effect.Effect<never, CommandRefused | BenchUnavailable> => {
    const refusal = cause.reasons
      .filter(Cause.isFailReason)
      .map((reason) => reason.error)
      .find((error) => error instanceof CommandRefused);

    if (refusal !== undefined) {
      return Effect.fail(refusal);
    }

    return Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.andThen(
          Effect.logError('The bench could not answer', cause),
          Effect.fail(new BenchUnavailable()),
        );
  });

const keepRefusal = (
  { answers }: OpenSession,
  { id }: Command,
  error: CommandRefused | BenchUnavailable,
) =>
  Effect.sync(() => {
    if (error instanceof CommandRefused) {
      answers.set(id, Effect.fail(error));
    }
  });

/** Sessions live in memory. A restart of the server ends them, so no event outlives its models. */
export const benchSessions = <Requirements>(
  options: BenchOptions<Requirements>,
): Layer.Layer<Bench, PackError, Requirements | PackFiles> =>
  Layer.effect(
    Bench,
    Effect.gen(function* () {
      const maximumSessions = options.maximumSessions ?? defaultSessions;
      const maximumCommands = options.maximumCommands ?? defaultCommands;
      const services = yield* Effect.context<Requirements>();
      const layerScope = yield* Scope.Scope;
      const cases = yield* readAllCases();
      const models = yield* readPartModels();
      const openLock = yield* Semaphore.make(1);
      const sessions = new Map<string, OpenSession>();

      const closeIdle = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;

        for (const [id, session] of sessions) {
          if (now - session.usedAt > idleMillis) {
            sessions.delete(id);
            yield* Scope.close(session.scope, Exit.void);
          }
        }
      });

      yield* closeIdle.pipe(Effect.repeat(Schedule.spaced('1 minute')), Effect.forkScoped);

      const find = Effect.fnUntraced(function* (id: string) {
        const session = sessions.get(id);

        if (session === undefined) {
          return yield* new SessionMissing();
        }

        session.usedAt = yield* Clock.currentTimeMillis;

        return session;
      });

      const openCase = Effect.fn('Bench.openCase')(
        function* (caseId: string, opening?: string) {
          const isRepeated = (open: OpenSession) =>
            open.opening === opening && open.pack.id === caseId;

          const known =
            opening === undefined
              ? undefined
              : Array.from(sessions).find(([, open]) => isRepeated(open));

          if (known !== undefined) {
            const [knownId, session] = known;

            session.usedAt = yield* Clock.currentTimeMillis;

            return { session: knownId, bench: project(session) };
          }

          const pack = cases.get(caseId);

          if (pack === undefined) {
            return yield* new CaseMissing();
          }

          if (sessions.size >= maximumSessions) {
            return yield* new BenchesFull();
          }

          const scope = yield* Scope.fork(layerScope);
          const memoMap = yield* Layer.makeMemoMap;

          const built = yield* Layer.buildWithMemoMap(options.simulation, memoMap, scope).pipe(
            Effect.provide(services),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
            Effect.orDie,
          );

          const session: OpenSession = {
            ...caseBench(pack),
            opening,
            scope,
            simulation: Context.get(built, Simulation),
            lock: yield* Semaphore.make(1),
            answers: new Map(),
            events: [],
            sequence: 0,
            usedAt: yield* Clock.currentTimeMillis,
          };

          const id = randomUUID();

          sessions.set(id, session);

          return { session: id, bench: project(session) };
        },
        Semaphore.withPermits(openLock, 1),
      );

      const resume = Effect.fn('Bench.resume')(function* (id: string) {
        return project(yield* find(id));
      });

      const answerCommand = Effect.fnUntraced(function* (session: OpenSession, command: Command) {
        const known = session.answers.get(command.id);

        if (known !== undefined) {
          return yield* known;
        }

        if (session.answers.size >= maximumCommands) {
          return yield* new CommandRefused({ reason: 'tooManyCommands' });
        }

        const events = yield* eventsOf(session, models, command).pipe(
          hideFailure,
          Effect.tapError((error) => keepRefusal(session, command, error)),
        );

        session.events = [...session.events, ...events];
        session.sequence += 1;

        const bench = project(session);

        session.answers.set(command.id, Effect.succeed(bench));

        return bench;
      });

      const send = Effect.fn('Bench.send')(function* (id: string, command: Command) {
        const session = yield* find(id);

        return yield* answerCommand(session, command).pipe(Semaphore.withPermits(session.lock, 1));
      });

      const entries = Array.from(cases.values(), ({ id, repair: { title, complaint } }) => ({
        caseId: id,
        title,
        complaint,
      }));

      const listed = entries.toSorted((one, other) => one.caseId.localeCompare(other.caseId));

      return { listCases: Effect.succeed(listed), openCase, resume, send };
    }),
  );
