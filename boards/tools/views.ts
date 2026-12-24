import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { argv, exit, stderr, stdin, stdout } from 'node:process';
import { Readable, Writable } from 'node:stream';
import { json } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';

import { Schema } from 'effect';
import { createServer } from 'vite-plus';

import { boardSchema } from '../../src/core/board.ts';
import type { Board } from '../../src/core/board.ts';

// Draws one projection's six views in a disposable Chrome: views.ts CHROME FOLDER [flag...] < projection.
// A problem before drawing starts exits with an error. Anything later is recorded as evidence.
const drawingLimit = 60_000;
const startLimit = 30_000;
const closingLimit = 2000;
const detailLength = 400;
const page = '/blind-views';

const decodeMessage = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Finite),
    method: Schema.optionalKey(Schema.String),
    params: Schema.optionalKey(Schema.Unknown),
    result: Schema.optionalKey(Schema.Unknown),
    error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
  }),
);

const decodeVersion = Schema.decodeUnknownSync(Schema.Struct({ product: Schema.String }));
const decodeTarget = Schema.decodeUnknownSync(Schema.Struct({ targetId: Schema.String }));
const decodeSession = Schema.decodeUnknownSync(Schema.Struct({ sessionId: Schema.String }));
const decodeConsole = Schema.decodeUnknownSync(Schema.Struct({ type: Schema.String }));

const decodeLog = Schema.decodeUnknownSync(
  Schema.Struct({ entry: Schema.Struct({ level: Schema.String, text: Schema.String }) }),
);

const decodeEvaluation = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      value: Schema.optionalKey(Schema.Unknown),
      objectId: Schema.optionalKey(Schema.String),
    }),
    exceptionDetails: Schema.optionalKey(Schema.Unknown),
  }),
);

const [chrome = '', scratch = '', ...flags] = argv.slice(2);
const problems: string[] = [];
const lost = Promise.withResolvers<never>();
const loaded = Promise.withResolvers<undefined>();

const describe = (value: unknown) => JSON.stringify(value).slice(0, detailLength);

const within = async <Value>(work: Promise<Value>, ms: number, message: string) => {
  const timer = new AbortController();

  const late = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(message);
  });

  try {
    return await Promise.race([work, late, lost.promise]);
  } finally {
    late.catch(() => undefined);
    timer.abort();
  }
};

const prepare = async () =>
  createServer({
    // The default loader writes a temporary file into the project, which may be read-only.
    configLoader: 'native',
    cacheDir: join(scratch, 'vite'),
    logLevel: 'silent',
    server: { host: 'localhost', port: 0, open: false, hmr: false, watch: null },
    plugins: [
      {
        name: 'blank-page',
        configureServer({ middlewares }) {
          middlewares.use(page, (_, response) => {
            response.setHeader('content-type', 'text/html');
            response.end('<!doctype html><link rel="icon" href="data:,">');
          });
        },
      },
    ],
  });

type Server = Awaited<ReturnType<typeof prepare>>;

const listen = async (server: Server) => {
  await server.listen();
  const address = server.httpServer?.address();

  if (typeof address !== 'object' || address === null) {
    throw new TypeError('No local address');
  }

  return `http://localhost:${address.port}${page}`;
};

const events: Partial<Record<string, (params: unknown) => void>> = {
  'Page.loadEventFired': () => {
    loaded.resolve(undefined);
  },
  'Inspector.targetCrashed': () => {
    lost.reject(new Error('The page crashed'));
  },
  'Runtime.exceptionThrown': (params) => {
    problems.push('Exception ' + describe(params));
  },
  'Runtime.consoleAPICalled': (params) => {
    if (['error', 'assert'].includes(decodeConsole(params).type)) {
      problems.push('Console ' + describe(params));
    }
  },
  'Log.entryAdded': (params) => {
    const { entry } = decodeLog(params);

    // Chrome logs WebGL errors as warnings, next to harmless driver performance notes.
    if (entry.level === 'error' || /WebGL: |GL_INVALID|CONTEXT_LOST/v.test(entry.text)) {
      problems.push('Log ' + describe(entry));
    }
  },
};

const connect = (commands: Writable, replies: Readable) => {
  const waiting = new Map<number, PromiseWithResolvers<unknown>>();
  let buffered = '';
  let sent = 0;

  const receive = (message: string) => {
    const { id, method = '', params, result, error } = decodeMessage(JSON.parse(message));

    if (id === undefined) {
      events[method]?.(params);
    } else if (error) {
      waiting.get(id)?.reject(new Error(error.message));
    } else {
      waiting.get(id)?.resolve(result);
    }
  };

  commands.on('error', lost.reject);

  replies.on('error', lost.reject);

  replies.on('close', () => {
    lost.reject(new Error('Chrome closed its replies'));
  });

  replies.setEncoding('utf8').on('data', (chunk: string) => {
    const messages = (buffered + chunk).split('\0');

    buffered = messages.pop() ?? '';

    // A throw in a stream callback would end the process before the cleanup.
    try {
      messages.forEach(receive);
    } catch (error) {
      lost.reject(new Error('Unreadable reply from Chrome', { cause: error }));
    }
  });

  return (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
    const reply = Promise.withResolvers<unknown>();

    sent += 1;
    waiting.set(sent, reply);
    commands.write(JSON.stringify({ id: sent, method, params, sessionId }) + '\0');

    return reply.promise;
  };
};

const launch = () => {
  const args = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--user-data-dir=' + join(scratch, 'chrome'),
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--disable-background-networking',
    '--disable-extensions',
    '--no-first-run',
    ...flags,
  ];

  return spawn(chrome, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
};

const attach = async (browser: ReturnType<typeof launch>) => {
  await once(browser, 'spawn');
  const [commands, replies] = browser.stdio.filter((pipe) => pipe !== null);

  if (!(commands instanceof Writable) || !(replies instanceof Readable)) {
    throw new TypeError('No connection to Chrome');
  }

  browser.once('exit', () => {
    lost.reject(new Error('Chrome stopped'));
  });

  return connect(commands, replies);
};

type Send = Awaited<ReturnType<typeof attach>>;

const run = async (
  send: Send,
  session: string,
  method: string,
  options: Record<string, unknown>,
) => {
  const params = { ...options, awaitPromise: true };
  const reply = decodeEvaluation(await send(method, params, session));

  if (reply.exceptionDetails !== undefined) {
    throw new Error(describe(reply.exceptionDetails));
  }

  return reply.result;
};

const drawBoard = async (send: Send, session: string, module: string, board: Board) => {
  const { value } = await run(send, session, 'Runtime.callFunctionOn', {
    functionDeclaration: 'function (board) { return this.draw(board); }',
    objectId: module,
    arguments: [{ value: board }],
    returnByValue: true,
  });

  return value;
};

const open = async (send: Send, url: string) => {
  const { product } = decodeVersion(await send('Browser.getVersion'));
  const { targetId } = decodeTarget(await send('Target.createTarget', { url: 'about:blank' }));
  const attached = await send('Target.attachToTarget', { targetId, flatten: true });
  const { sessionId } = decodeSession(attached);
  const domains = ['Page', 'Runtime', 'Log', 'Inspector'];

  await Promise.all(domains.map(async (domain) => send(domain + '.enable', {}, sessionId)));
  await send('Page.navigate', { url }, sessionId);
  await loaded.promise;
  const expression = "import('/boards/tools/viewPage.ts')";
  const { objectId: module } = await run(send, sessionId, 'Runtime.evaluate', { expression });

  if (module === undefined || problems.length > 0) {
    throw new Error('The page failed before drawing: ' + problems.join('; '));
  }

  return { product, sessionId, module };
};

const record = async (send: Send, url: string, board: Board) => {
  const opened = within(open(send, url), startLimit, 'Chrome did not open the page');
  const { product, sessionId, module } = await opened;
  const drawing = drawBoard(send, sessionId, module, board);
  const drawn = within(drawing, drawingLimit, 'Drawing took over 60 s');

  const views = await drawn.catch((error: unknown) => {
    problems.push(String(error));

    return [];
  });

  return { chrome: product, problems, views };
};

const browse = async (url: string, board: Board) => {
  const browser = launch();

  try {
    return await record(await attach(browser), url, board);
  } finally {
    const gone = once(browser, 'exit');

    if (browser.exitCode === null && browser.kill('SIGKILL')) {
      await gone;
    }
  }
};

const capture = async () => {
  lost.promise.catch(() => undefined);
  const board = Schema.decodeUnknownSync(boardSchema)(await json(stdin));
  const server = await prepare();

  try {
    return await browse(await listen(server), board);
  } finally {
    // A lingering Vite handle must not hold up a finished capture.
    await Promise.race([server.close(), delay(closingLimit)]);
  }
};

const outcome = await capture().catch(String);

if (typeof outcome === 'string') {
  stderr.write(outcome + '\n', () => exit(1));
} else {
  stdout.write(JSON.stringify(outcome), () => exit(0));
}
