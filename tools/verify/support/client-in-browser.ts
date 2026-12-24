/**
 * El cliente compilado y la API del proceso, en una sola dirección, abiertos en un navegador de verdad.
 *
 * Es el mismo reparto que en producción: el servidor web entrega los archivos y pasa `/api` a la API. El
 * navegador es el que `npm ci` instala para puppeteer, que ya imprime las facturas; no hay otra dependencia.
 */
import { createServer, request, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import puppeteer, { type Browser } from 'puppeteer';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};
/** Las direcciones de la API que puede llevar escritas una compilación: la de desarrollo y la que se rellena al desplegar. */
const BUILT_API_URLS = /http:\/\/localhost:3000\/api\/v1|__API_URL__/g;

export interface ServedClient {
  url: string;
  close(): Promise<void>;
}

export async function serveClient(app: NestFastifyApplication, dist: string): Promise<ServedClient> {
  if (!existsSync(join(dist, 'index.html'))) {
    throw new Error(`No hay cliente compilado en ${dist}: ejecuta antes «npx nx build client-web».`);
  }
  await app.listen(0, '127.0.0.1');
  const api = (app.getHttpServer().address() as AddressInfo).port;
  const cache = new Map<string, Buffer>();

  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (path.startsWith('/api/')) {
      const forwarded = request({ host: '127.0.0.1', port: api, path: req.url, method: req.method, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      forwarded.on('error', () => res.writeHead(502).end());
      req.pipe(forwarded);
      return;
    }
    const relative = normalize(path).replace(/^(\.\.[/\\])+/, '');
    // A page of the application is the application; a missing file is a missing file.
    const file = extname(relative) ? join(dist, relative) : join(dist, 'index.html');
    let body = cache.get(file);
    if (!body) {
      if (!existsSync(file)) return void res.writeHead(404).end();
      body = readFileSync(file);
      if (/\.(js|html)$/.test(file)) body = Buffer.from(body.toString('utf8').replace(BUILT_API_URLS, `${origin()}/api/v1`));
      cache.set(file, body);
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  });
  const origin = () => `http://localhost:${(server.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: origin(),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** `PUPPETEER_EXECUTABLE_PATH` elige otro Chromium ya instalado. */
export function openBrowser(): Promise<Browser> {
  return puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
}
