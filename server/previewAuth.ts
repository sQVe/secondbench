import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { betterAuth } from 'better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import { magicLink } from 'better-auth/plugins/magic-link';

interface LocalAuth {
  login: (request: IncomingMessage) => Promise<string>;
  verify: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  signedIn: (request: IncomingMessage) => Promise<boolean>;
  dispose: () => Promise<void>;
}

const lifetime = 300;
const redirect = 303;

const secretSize = 32;
const second = 1000;

export const localAuth = async (origin: string): Promise<LocalAuth> => {
  const directory = '/run/user/' + userInfo().uid;
  const runtime = existsSync(directory) ? directory : tmpdir();
  const folder = await mkdtemp(join(runtime, 'secondbench-'));
  const path = join(folder, 'sign-in.txt');
  const database = new DatabaseSync(':memory:');
  let expiry: NodeJS.Timeout | undefined;

  const clear = async () => {
    clearTimeout(expiry);
    await rm(path, { force: true });
  };

  const secret = randomBytes(secretSize).toString('hex');

  const auth = betterAuth({
    baseURL: origin,
    secret,
    database,
    advanced: {
      cookiePrefix: 'secondbench-' + new URL(origin).port,
      defaultCookieAttributes: { path: '/api/preview', sameSite: 'strict' },
    },
    session: { expiresIn: 3600, disableSessionRefresh: true },
    plugins: [
      magicLink({
        storeToken: 'hashed',
        expiresIn: lifetime,
        async sendMagicLink({ url }) {
          await clear();
          await writeFile(path, url + '\n', { mode: 0o600, flag: 'wx' });

          expiry = setTimeout(() => {
            void clear().catch(() => undefined);
          }, lifetime * second).unref();
        },
      }),
    ],
  });

  try {
    const context = await auth.$context;

    await context.runMigrations();
  } catch (error) {
    database.close();
    await rm(folder, { recursive: true, force: true });
    throw error;
  }

  let pending: Promise<string> | undefined;
  let next = 0;

  const issue = async (request: IncomingMessage) => {
    const headers = fromNodeHeaders(request.headers);

    await auth.api.signInMagicLink({
      headers,
      body: { email: 'local@secondbench.invalid', callbackURL: '/?preview' },
    });

    next = Date.now() + lifetime * second;

    return path;
  };

  return {
    login(request) {
      const refresh = Date.now() >= next || !existsSync(path);

      if (refresh && !pending) {
        pending = issue(request).finally(() => {
          pending = undefined;
        });
      }

      return pending ?? Promise.resolve(path);
    },
    async verify(request, response) {
      const token = new URL(request.url ?? '/', origin).searchParams.get('token') ?? '';
      const url = new URL('/api/auth/magic-link/verify', origin);

      url.searchParams.set('token', token);
      url.searchParams.set('callbackURL', '/?preview');

      const verified = await auth.handler(
        new Request(url, { headers: fromNodeHeaders(request.headers) }),
      );

      const cookies = verified.headers.getSetCookie();
      const accepted = cookies.length > 0;
      const page = accepted ? '/?preview' : '/?preview=stale-link';

      next = 0;

      if (accepted) {
        await clear();
        response.setHeader('Set-Cookie', cookies);
      }

      response.writeHead(redirect, { Location: page });
      response.end();
    },
    async signedIn(request) {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });

      return session !== null;
    },
    async dispose() {
      database.close();
      await clear();
      await rm(folder, { recursive: true, force: true });
    },
  };
};
