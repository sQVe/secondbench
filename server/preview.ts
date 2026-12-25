import type { IncomingMessage, ServerResponse } from 'node:http';

import { layoutLimit, layoutMebibytes } from '../src/core/board.ts';
import { localAuth } from './previewAuth.ts';
import { MissingKicadError, importPreview } from './previewWorker.ts';

interface PreviewServer {
  middleware: (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
  dispose: () => Promise<void>;
}

interface PreviewOptions {
  readonly authenticate?: typeof localAuth;
  readonly uploadTimeout?: number;
}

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
const estimating = prefix + '/estimate-outline';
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

const uploader = (run: typeof importPreview, uploadTimeout: number) => {
  let reading = 0;
  let active = false;
  const busy = 'An import is running. Try again shortly.';
  const full = () => reading >= maxUploads || active;

  return async (request: IncomingMessage, response: ServerResponse, estimateOutline: boolean) => {
    if (full()) {
      reply(response, status.busy, busy);

      return;
    }

    reading++;

    const source = await receive(request, response, uploadTimeout).finally(() => {
      reading--;
    });

    if (!source) {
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

    active = true;

    try {
      const result = await run(source, controller.signal, estimateOutline);

      if (typeof result === 'string') {
        reply(response, status.layout, result);

        return;
      }

      const offered = 'estimate' in result;
      const code = offered ? status.estimate : status.ok;
      const body = offered ? result.estimate : result.board;

      response.writeHead(code, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    } finally {
      active = false;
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
  const upload = uploader(run, options.uploadTimeout ?? timeout);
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

    if (path !== prefix && path !== estimating) {
      reply(response, status.missing, 'Unknown preview.');

      return;
    }

    await upload(request, response, path === estimating);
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
