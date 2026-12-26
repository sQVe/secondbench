import { NodeServices } from '@effect/platform-node';
import { Config, Effect, FileSystem, Layer, Option, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { instructions } from './instructions.ts';
import {
  answerSchema,
  effort,
  model,
  ModelUnavailable,
  ofThisPart,
  outputTokens,
  PartModel,
  PartRefused,
  readEstimate,
  worstCost,
} from './model.ts';
import type { ModelAnswer } from './model.ts';

const micros = 1_000_000;

const values = {
  '--tools': '',
  '--setting-sources': '',
  '--model': model,
  '--effort': effort,
  '--system-prompt': instructions,
  '--output-format': 'json',
  '--json-schema': JSON.stringify(answerSchema),
};

// The text comes from strangers, so nothing that it says may reach a tool, a file or a setting.
const flags = [
  '--print',
  '--safe-mode',
  '--strict-mcp-config',
  '--no-session-persistence',
  ...Object.entries(values).flat(),
];

/**
 * All that the command gets from the environment. A key or another provider in there would pay instead of the login.
 */
const passed = [
  'HOME',
  'PATH',
  'USER',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'HTTPS_PROXY',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
];

const limits = {
  CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(outputTokens),
  // With more tries an outage takes longer than the deadline and looks like one bad part.
  CLAUDE_CODE_MAX_RETRIES: '2',
};

const environment = Effect.forEach(passed, (name) =>
  Config.String(name).pipe(
    Config.withDefault(undefined),
    Effect.map((value) => [name, value] as const),
  ),
).pipe(Effect.map((found) => ({ ...Object.fromEntries(found), ...limits })));

const result = Schema.Struct({
  type: Schema.Literal('result'),
  is_error: Schema.Boolean,
  subtype: Schema.String,
  total_cost_usd: Schema.Finite,
  api_error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  api_error_status: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  structured_output: Schema.optionalKey(Schema.Unknown),
});

/** With some settings the command prints every event, and the result is one of them. */
const printed = Schema.fromJsonString(Schema.Union([Schema.Array(Schema.Unknown), result]));
const decodePrinted = Schema.decodeOption(printed);
const isResult = Schema.is(result);

const readResult = (text: string) => {
  const found = Option.getOrUndefined(decodePrinted(text));
  const events: readonly unknown[] = Array.isArray(found) ? found : [found];

  return events.find(isResult);
};

type Result = typeof result.Type;

/** The model did answer, but the answer was cut off or never had the right form. */
const isCutOff = ({ subtype, api_error: problem }: Result) =>
  subtype.startsWith('error_max_') || problem === 'max_output_tokens';

const hexadecimal = 16;

/**
 * The command replaces "@file" with what that file holds, and "ultrathink" makes the model think longer. Written as
 * a code, a letter means the same in JSON but does nothing.
 */
const harmless = (part: string) =>
  part.replaceAll(
    /@|u(?=ltra)/gi,
    (letter) => String.raw`\u00` + letter.charCodeAt(0).toString(hexadecimal),
  );

const unavailable = (reason: string) => new ModelUnavailable({ reason, charged: false });

/**
 * Asks the model through the `claude` command and the login of whoever runs this server. That login may
 * serve nobody else, so a server for others needs a key. The cost is what the same use costs with a key.
 */
export const commandModel: Layer.Layer<PartModel, Config.ConfigError> = Layer.effect(
  PartModel,
  Effect.gen(function* () {
    const command = yield* Config.String('SECONDBENCH_AI_COMMAND');
    const env = yield* environment;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const files = yield* FileSystem.FileSystem;

    // Nobody else can leave a file here for the command to find.
    const folder = yield* Effect.orDie(
      files.makeTempDirectoryScoped({ prefix: 'secondbench-ai-' }),
    );

    const ask = Effect.fn('commandModel.ask')(
      function* (part: string): Effect.fn.Return<ModelAnswer, PartRefused | ModelUnavailable> {
        // An answer above the budget is lost, so any whole answer must fit. Without one, the command asks up to three
        // times for the rest of an answer that is cut off.
        const budget = String(worstCost(part) / micros);
        const input = Stream.make(harmless(part)).pipe(Stream.encodeText);

        const invocation = ChildProcess.make(command, [...flags, '--max-budget-usd', budget], {
          cwd: folder,
          env,
          extendEnv: false,
          // In a group of its own the command would run on after Ctrl-C stops this server.
          detached: false,
          stdin: input,
          stderr: 'ignore',
          forceKillAfter: '1 second',
        });

        const text = yield* spawner
          .string(invocation)
          .pipe(Effect.mapError(() => unavailable('The command does not run')));

        const reply = readResult(text);

        if (!reply) {
          return yield* unavailable('The command gave no result');
        }

        const cost = Math.ceil(reply.total_cost_usd * micros);

        if (!reply.is_error || isCutOff(reply)) {
          return { estimate: readEstimate(reply.structured_output), cost };
        }

        const code = reply.api_error_status ?? 0;

        const problem = {
          reason: 'The command failed with HTTP status ' + code,
          charged: cost > 0,
        };

        return ofThisPart.has(code)
          ? yield* new PartRefused(problem)
          : yield* new ModelUnavailable(problem);
      },
      (effect) =>
        Effect.timeoutOrElse(effect, {
          duration: '60 seconds',
          orElse: () => Effect.fail(new PartRefused({ reason: 'No reply in time', charged: true })),
        }),
    );

    return { ask };
  }),
).pipe(Layer.provide(NodeServices.layer));
