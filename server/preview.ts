import type { IncomingMessage, ServerResponse } from 'node:http';

import { layoutLimit, layoutMebibytes } from '../src/core/board.ts';
import type { Board, OutlineEstimate } from '../src/core/board.ts';
import type { PartEstimates } from '../src/core/correction.ts';
import { localAuth } from './previewAuth.ts';
import { localEstimator } from './previewEstimates.ts';
import type { Estimator } from './previewEstimates.ts';
import { MissingKicadError, importPreview } from './previewWorker.ts';

interface PreviewServer {
  middleware: (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
  dispose: () => Promise<void>;
}

interface PreviewOptions {
  readonly authenticate?: typeof localAuth;
  readonly estimator?: Estimator;
  readonly uploadTimeout?: number;
}

/** What the user agreed to for these exact bytes. */
interface Consent {
  readonly outline: boolean;
  readonly parts: boolean;
}

/** A board, with the answers of the AI that this server saved before. */
type BoardReply = Board & { readonly saved?: PartEstimates };

const status = {
  ok: 200,
  invalid: 400,
  login: 401,
  denied: 403,
  missing: 404,
  timeout: 408,
  estimate: 409,
  large: 413,
  format: 415,
  layout: 422,
  busy: 429,
  unavailable: 503,
};

const timeout = 15_000;
const maxUploads = 2;
const prefix = '/api/preview';

const imports = new Map<string, Consent>([
  [prefix, { outline: false, parts: false }],
  [prefix + '/estimate-outline', { outline: true, parts: false }],
  [prefix + '/estimate-parts', { outline: false, parts: true }],
  [prefix + '/estimate-outline-and-parts', { outline: true, parts: true }],
]);

const verify = '/api/auth/magic-link/verify?';
const loopback = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1']);

const read = async (request: IncomingMessage, length: number) => {
  const source = Buffer.alloc(length);
  let size = 0;

  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk)) {
      return undefined;
    }

    size += chunk.length;

    if (size > length) {
      return undefined;
    }

    chunk.copy(source, size - chunk.length);
  }

  return size === length ? source : undefined;
};

const reply = (response: ServerResponse, code: number, message: string) => {
  response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(message);
};

const send = (
  response: ServerResponse,
  code: number,
  body: BoardReply | OutlineEstimate | PartEstimates,
) => {
  response.writeHead(code, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};

const receive = async (
  request: IncomingMessage,
  response: ServerResponse,
  uploadTimeout: number,
) => {
  const length = Number(request.headers['content-length']);

  if (!Number.isSafeInteger(length) || length < 1 || length > layoutLimit) {
    reply(response, status.large, `Choose one non-empty layout up to ${layoutMebibytes} MiB.`);

    return undefined;
  }

  if (
    request.headers['content-type'] !== 'application/octet-stream' ||
    request.headers['content-encoding'] !== undefined
  ) {
    reply(response, status.format, 'Choose an uncompressed .kicad_pcb file.');

    return undefined;
  }

  const timer = setTimeout(() => {
    response.shouldKeepAlive = false;
    reply(response, status.timeout, 'Upload timed out. Please try again.');
  }, uploadTimeout);

  const source = await read(request, length)
    .catch(() => undefined)
    .finally(() => {
      clearTimeout(timer);
    });

  if (response.writableEnded || response.destroyed) {
    return undefined;
  }

  if (!source) {
    reply(response, status.invalid, 'Incomplete upload.');
  }

  return source;
};

const uploader = (run: typeof importPreview, estimator: Estimator, uploadTimeout: number) => {
  let reading = 0;
  let active: { readonly left: AbortSignal; readonly ended: Promise<undefined> } | undefined;
  const busy = 'An import is running. Try again shortly.';
  const running = () => active !== undefined && !active.left.aborted;
  const full = () => reading >= maxUploads || running();

  return async (request: IncomingMessage, response: ServerResponse, consent: Consent) => {
    if (full()) {
      reply(response, status.busy, busy);

      return;
    }

    reading++;

    const source = await receive(request, response, uploadTimeout)
      .then(async (bytes) => {
        // Whoever stops an import can start the next one before the first has ended.
        if (bytes && !running()) {
          await active?.ended;
        }

        return bytes;
      })
      .finally(() => {
        reading--;
      });

    if (!source || response.writableEnded || response.destroyed) {
      return;
    }

    if (active) {
      reply(response, status.busy, busy);

      return;
    }

    const controller = new AbortController();

    response.once('close', () => {
      controller.abort();
    });

    const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

    active = { left: controller.signal, ended };

    try {
      const { signal } = controller;
      const result = await run(source, signal, consent.outline);

      if (typeof result === 'string') {
        reply(response, status.layout, result);

        return;
      }

      if ('estimate' in result) {
        send(response, status.estimate, result.estimate);

        return;
      }

      const { board, descriptions } = result;

      if (consent.parts) {
        const found = await estimator.estimate(descriptions, signal);

        send(response, status.ok, { asked: descriptions.length, ...found });

        return;
      }

      const known = await estimator.look(descriptions);

      if (!known) {
        send(response, status.ok, board);

        return;
      }

      const { estimates, left } = known;
      const saved = { asked: descriptions.length, sent: 0, estimates };

      send(response, status.ok, { ...board, ...(left > 0 ? { estimable: left } : {}), saved });
    } finally {
      active = undefined;
      end(undefined);
    }
  };
};

const allowed = (request: IncomingMessage) => {
  const { remoteAddress, localPort } = request.socket;
  const host = request.headers.host;

  if (!loopback.has(remoteAddress ?? '') || host !== 'localhost:' + localPort) {
    return false;
  }

  if (request.method === 'GET') {
    return request.url?.startsWith(verify) === true;
  }

  return request.method === 'POST' && request.headers.origin === 'http://' + host;
};

export const previewServer = (
  run: typeof importPreview = importPreview,
  options: PreviewOptions = {},
): PreviewServer => {
  const authenticate = options.authenticate ?? localAuth;
  const estimator = options.estimator ?? localEstimator;
  const upload = uploader(run, estimator, options.uploadTimeout ?? timeout);
  let login: ReturnType<typeof localAuth> | undefined;

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? '';

    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');

    if (!allowed(request)) {
      reply(response, status.denied, 'Use the preview page on localhost.');

      return;
    }

    login ??= authenticate('http://' + request.headers.host).catch((error: unknown) => {
      login = undefined;
      throw error;
    });

    const account = await login;

    if (request.method === 'GET') {
      await account.verify(request, response);

      return;
    }

    if (path === prefix + '/login') {
      const link = await account.login(request);

      reply(response, status.ok, link);

      return;
    }

    if (!(await account.signedIn(request))) {
      reply(response, status.login, 'Sign in to open a private board.');

      return;
    }

    if (path === prefix + '/session') {
      reply(response, status.ok, 'Signed in');

      return;
    }

    const consent = imports.get(path);

    if (!consent) {
      reply(response, status.missing, 'Unknown preview.');

      return;
    }

    await upload(request, response, consent);
  };

  return {
    middleware(request: IncomingMessage, response: ServerResponse, next: () => void) {
      const path = request.url ?? '';

      if (!path.startsWith(prefix) && !path.startsWith(verify)) {
        next();

        return;
      }

      void handle(request, response).catch((error: unknown) => {
        const reason =
          error instanceof MissingKicadError ? error.message : 'Private preview is unavailable.';

        if (!response.headersSent) {
          reply(response, status.unavailable, reason);
        }
      });
    },
    async dispose() {
      // A failed sign-in setup has already answered its request and leaves nothing to dispose.
      const account = await login?.catch(() => undefined);

      await account?.dispose();
    },
  };
};
