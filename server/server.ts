import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';

const statusOk = 200;
const statusNotFound = 404;
const readMethods = new Set(['GET', 'HEAD']);

const absoluteFormPrefix = /^[a-z][\d+.a-z-]*:\/\/[^/?]*/i;

const requestPath = (request: IncomingMessage): string => {
  const target = (request.url ?? '').replace(absoluteFormPrefix, '');
  const queryStart = target.indexOf('?');

  return queryStart === -1 ? target : target.slice(0, queryStart);
};

const isHealthRequest = (request: IncomingMessage): boolean => {
  const path = requestPath(request);

  return readMethods.has(request.method ?? '') && path === '/health';
};

export const createSecondbenchServer = (): Server =>
  createServer((request, response) => {
    if (isHealthRequest(request)) {
      response.writeHead(statusOk, { 'content-type': 'text/plain' });
      response.end('ok');

      return;
    }

    response.writeHead(statusNotFound, { 'content-type': 'text/plain' });
    response.end('not found');
  });
