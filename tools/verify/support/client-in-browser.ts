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
import puppeteer, { type Browser, type BrowserContext, type Page, type Viewport } from 'puppeteer';
import { seenContrast } from './seen-contrast';
import { QA_OWNER_PASSWORD } from './qa-company-session';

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

/** Quieta: sin peticiones en curso, sin indicador de carga y con sus fuentes. */
export async function settled(page: Page): Promise<void> {
  await page.waitForNetworkIdle({ idleTime: 350, concurrency: 1, timeout: 15_000 }).catch(() => undefined);
  await page
    .waitForFunction(() => !document.querySelector('vx-spinner, .skeleton, [aria-busy="true"]'), { timeout: 8_000 })
    .catch(() => undefined);
}

/** Entra por la pantalla de acceso. Devuelve la dirección de su empresa: `…/e/<empresa>`. */
export async function enterCompany(page: Page, url: string, email: string): Promise<string> {
  await page.goto(`${url}/es/auth/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[autocomplete="username"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(QA_OWNER_PASSWORD);
  const answered = page.waitForResponse((r) => r.url().includes('/auth/login') && r.request().method() === 'POST', { timeout: 30_000 });
  await page.locator('button[type="submit"]').click();
  const status = (await answered).status();
  if (status >= 400) throw new Error(`El inicio de sesión respondió HTTP ${status}`);
  await page.waitForFunction(() => location.pathname.startsWith('/e/') && !!document.querySelector('nav.rail'), { timeout: 30_000 });
  return page.url().replace(/(\/e\/[^/#?]+).*/, '$1');
}

const PASSWORD_WINDOW = '#step-up-credential';

/** Si la pantalla pide otra vez la contraseña antes de enseñarse, la da. Devuelve si la pedía. */
export async function confirmPassword(page: Page): Promise<boolean> {
  if (!(await page.$(PASSWORD_WINDOW))) return false;
  await page.locator(PASSWORD_WINDOW).fill(QA_OWNER_PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForSelector(PASSWORD_WINDOW, { hidden: true, timeout: 15_000 });
  await settled(page);
  return true;
}

const untranslated = new WeakMap<Page, string[]>();

/**
 * Los textos que la página ha pedido y ningún catálogo tiene, desde la última vez que se preguntó.
 *
 * El cliente lo avisa en la consola y enseña el final de la clave («Backup codes»): en pantalla
 * parece un texto en inglés más, así que quien lo mira no sabe que falta.
 */
export const takeUntranslated = (page: Page): string[] => [...new Set(untranslated.get(page)?.splice(0) ?? [])];

/** Una pestaña lista para medir: sin animaciones, para no medir un color a medio camino. */
export async function openPage(context: BrowserContext, viewport: Viewport = { width: 1440, height: 900 }): Promise<Page> {
  // Una ventana por página: el navegador congela las pestañas que no están delante.
  const page = await context.newPage({ type: 'window' });
  await page.emulateFocusedPage(true);
  await page.setViewport(viewport);
  await page.setBypassCSP(true);
  const missing: string[] = [];
  untranslated.set(page, missing);
  page.on('console', (message) => {
    if (message.text().startsWith('[i18n] Missing translation')) missing.push(message.text().replace('[i18n] Missing translation: ', ''));
  });
  await page.evaluateOnNewDocument(() => {
    const still = document.createElement('style');
    still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.documentElement?.append(still);
    addEventListener('DOMContentLoaded', () => document.head.append(still));
  });
  return page;
}

const AXE = require.resolve('axe-core/axe.min.js');
/** WCAG 2.0, 2.1 y 2.2, niveles A y AA. axe no cubre todo WCAG: cero fallos no es una declaración de conformidad. */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Lo que axe señala dentro de una pieza ajena que lo hace a propósito. Con su motivo, y solo ahí. */
const THIRD_PARTY: { rules: string[]; inside: string; because: string }[] = [
  {
    rules: ['aria-required-children', 'scrollable-region-focusable'],
    inside: '.handsontable',
    because: 'la cuadrícula se recorre con las flechas desde su celda activa: la biblioteca deja su marco con tabindex="-1" y role="presentation" a propósito, y dibuja sus cabeceras en capas superpuestas',
  },
];

export interface AxeViolation {
  rule: string;
  help: string;
  nodes: number;
  example: string;
}

/**
 * Lo que axe encuentra en lo que hay en pantalla ahora: todas las reglas de WCAG, o solo `rules`.
 *
 * El contraste que axe no sabe determinar se mide mirando (`seenContrast`), y si tampoco así se sabe,
 * cuenta como fallo. Dockview deja encima de las ventanas una capa vacía y transparente para los paneles
 * flotantes; con ella axe contestaba «no se puede saber» de todo lo que hay dentro de una ventana, y como
 * eso no es una falta, las mediciones en verde no habían mirado el contraste de ninguna (V-15).
 *
 * Si algo se va de la pantalla a mitad de la medición —un aviso que se cierra solo—, lo medido ya no es lo
 * que se ve, y se mide otra vez lo que quedó. Una pantalla que no se está quieta tras `tries` intentos es un fallo.
 */
export async function axeViolations(page: Page, rules?: string[], tries = 3): Promise<AxeViolation[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: AXE });
  const { violations, unknown } = await page.evaluate(
    async (runOnly, thirdParty) => {
      interface Found { id: string; help: string; nodes: { target: unknown[]; html: string; failureSummary?: string; any?: { message: string; data?: { messageKey?: string } }[] }[] }
      const axe = (window as unknown as { axe: { run(root: Document, options: unknown): Promise<{ violations: Found[]; incomplete: Found[] }> } }).axe;
      const theirs = (rule: string, target: unknown[]) =>
        thirdParty.some((piece) => piece.rules.includes(rule) && document.querySelector(String(target[0]))?.closest(piece.inside));
      const aside = document.createElement('style');
      aside.textContent = '.dv-floating-overlay-host:empty{display:none!important}';
      document.head.append(aside);
      const found = await axe.run(document, { runOnly, resultTypes: ['violations', 'incomplete'] });
      aside.remove();
      return {
        violations: found.violations
          .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !theirs(v.id, n.target)) }))
          .filter((v) => v.nodes.length)
          .map((v) => ({
            rule: v.id,
            help: v.help,
            nodes: v.nodes.length,
            example: v.nodes
              .slice(0, 3)
              .map((n) => `${n.target.join(' ')}  ${(n.failureSummary ?? '').replace(/\s+/g, ' ').match(/contrast of [\d.]+[^)]*\)/)?.[0] ?? n.html.slice(0, 140)}`)
              .join('\n      '),
          })),
        //  Una sola letra puede ser un texto o un dibujo, y a un dibujo no se le pide 4.5:1.
        unknown: found.incomplete
          .filter((v) => v.id === 'color-contrast')
          .flatMap((v) => v.nodes)
          .filter((n) => n.any?.[0]?.data?.messageKey !== 'shortTextContent')
          .map((n) => ({ selector: n.target.join(' '), why: n.any?.[0]?.message ?? '' })),
      };
    },
    rules ? { type: 'rule', values: rules } : { type: 'tag', values: WCAG },
    THIRD_PARTY,
  );
  const faint: string[] = [];
  for (const { selector, why } of unknown) {
    const seen = await seenContrast(page, selector);
    if (seen === 'covered') continue;
    if (seen === 'gone' && tries > 1) return axeViolations(page, rules, tries - 1);
    if (seen === 'gone') {
      faint.push(`${selector}  la pantalla cambia mientras se mide`);
      continue;
    }
    if (!seen) faint.push(`${selector}  ${why}`);
    else if (seen.ratio < seen.wanted) faint.push(`${selector}  contrast of ${seen.ratio}, visto en pantalla (${seen.colours}); hace falta ${seen.wanted}`);
  }
  if (faint.length) violations.push({ rule: 'color-contrast', help: 'Contrast measured on what is seen', nodes: faint.length, example: faint.slice(0, 3).join('\n      ') });
  return violations;
}
