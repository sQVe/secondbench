import { createServer } from 'node:http';
import type { Server } from 'node:http';

const statusOk = 200;
const statusNotFound = 404;

export const createSecondbenchServer = (): Server =>
  createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(statusOk, { 'content-type': 'text/plain' });
      response.end('ok');

      return;
    }

    response.writeHead(statusNotFound, { 'content-type': 'text/plain' });
    response.end('not found');
  });
