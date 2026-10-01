import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.CLIENT_PORT) || 5173;
const apiOrigin = process.env.API_ORIGIN || 'http://127.0.0.1:3199';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp']
]);

async function bodyBuffer(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function proxyApi(request, response) {
  const target = new URL(request.url, apiOrigin);
  const headers = { ...request.headers, host: target.host };
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await bodyBuffer(request);
  const upstream = await fetch(target, { method: request.method, headers, body });
  response.writeHead(upstream.status, Object.fromEntries(upstream.headers));
  response.end(Buffer.from(await upstream.arrayBuffer()));
}

async function serveFile(request, response) {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  const cleanPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const requested = cleanPath ? path.join(root, cleanPath) : path.join(root, 'index.html');
  const resolved = path.resolve(requested);
  const target = resolved.startsWith(path.resolve(root)) ? resolved : path.join(root, 'index.html');

  try {
    const file = await fs.readFile(target);
    response.writeHead(200, { 'content-type': types.get(path.extname(target)) || 'application/octet-stream' });
    response.end(file);
  } catch {
    const file = await fs.readFile(path.join(root, 'index.html'));
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(file);
  }
}

const server = http.createServer((request, response) => {
  if (request.url.startsWith('/api/')) {
    proxyApi(request, response).catch((error) => {
      response.writeHead(502, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: error.message || 'API proxy failed.' }));
    });
    return;
  }
  serveFile(request, response).catch((error) => {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: error.message || 'Static server failed.' }));
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Local client server running at http://127.0.0.1:${port}`);
});
