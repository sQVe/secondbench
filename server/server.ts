import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';

const statusOk = 200;
const statusNotFound = 404;
const readMethods = new Set(['GET', 'HEAD']);

const isHealthRequest = (request: IncomingMessage): boolean => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;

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
