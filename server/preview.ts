import type { IncomingMessage, ServerResponse } from 'node:http';

import { localAuth } from './previewAuth.ts';
import { importLayout } from './previewWorker.ts';

interface PreviewServer {
  middleware: (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
  dispose: () => Promise<void>;
}

const bytes = 4_194_304;

const status = {
  ok: 200,
  invalid: 400,
  login: 401,
  denied: 403,
  missing: 404,
  large: 413,
  format: 415,
  layout: 422,
  busy: 429,
  unavailable: 503,
};

const timeout = 15_000;
const prefix = '/api/preview';
const verify = '/api/auth/magic-link/verify?';
const loopback = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1']);

const read = async (request: IncomingMessage, length: number) => {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk)) {
      return undefined;
    }

    size += chunk.length;

    if (size > length) {
      return undefined;
    }

    chunks.push(chunk);
  }

  return size === length ? Buffer.concat(chunks) : undefined;
};

const reply = (response: ServerResponse, code: number, message: string) => {
  response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(message);
};

const upload = async (
  request: IncomingMessage,
  response: ServerResponse,
  run: typeof importLayout,
) => {
  const length = Number(request.headers['content-length']);

  if (!Number.isSafeInteger(length) || length < 1 || length > bytes) {
    reply(response, status.large, 'Choose one non-empty layout up to 4 MiB.');

    return;
  }

  if (
    request.headers['content-type'] !== 'application/octet-stream' ||
    request.headers['content-encoding'] !== undefined
  ) {
    reply(response, status.format, 'Choose an uncompressed .kicad_pcb file.');

    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => request.destroy(), timeout);

  response.once('close', () => {
    controller.abort();
  });

  const source = await read(request, length).finally(() => {
    clearTimeout(timer);
  });

  if (!source || controller.signal.aborted) {
    reply(response, status.invalid, 'Incomplete upload.');

    return;
  }

  const result = await run(source, controller.signal);

  if (typeof result === 'string') {
    reply(response, status.layout, result);

    return;
  }

  response.writeHead(status.ok, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(result));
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

export const previewServer = (run: typeof importLayout = importLayout): PreviewServer => {
  let login: ReturnType<typeof localAuth> | undefined;
  let active = false;

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? '';

    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');

    if (!allowed(request)) {
      reply(response, status.denied, 'Use the preview page on localhost.');

      return;
    }

    login ??= localAuth('http://' + request.headers.host);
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

    if (path !== prefix) {
      reply(response, status.missing, 'Unknown preview.');

      return;
    }

    if (active) {
      reply(response, status.busy, 'An import is running. Try again shortly.');

      return;
    }

    active = true;

    try {
      await upload(request, response, run);
    } finally {
      active = false;
    }
  };

  return {
    middleware(request: IncomingMessage, response: ServerResponse, next: () => void) {
      const path = request.url ?? '';

      if (!path.startsWith(prefix) && !path.startsWith(verify)) {
        next();

        return;
      }

      void handle(request, response).catch(() => {
        if (!response.headersSent) {
          reply(response, status.unavailable, 'Private preview is unavailable.');
        }
      });
    },
    async dispose() {
      const account = await login;

      await account?.dispose();
    },
  };
};
