/**
 * Cada pantalla del producto, abierta en un navegador de verdad: ninguna falla axe, en claro ni en oscuro.
 *
 * El lector estático (`accessible-names`), el contraste de los tokens (`lint:contrast`) y las pruebas de
 * los componentes miran piezas. Aquí se mira lo que recibe una persona: la aplicación compilada, con la API y
 * la base de datos, en una empresa QA con un registro en cada lista (auditoría de responsabilidades, V-15).
 *
 *   · A 320 px de ancho ninguna pantalla pierde nada por el borde (WCAG 1.4.10, V-25): lo que no cabe se
 *     recoloca, o se desplaza dentro de su caja.
 *   · Ninguna dice que no pudo leer algo: medir el aviso de que falló no es medir la pantalla.
 *   · Todas empiezan igual (V-16): un título, del mismo tamaño y a la misma distancia del borde.
 *   · Las pantallas salen de donde se declaran —los manifiestos de módulo y el registro de Ajustes—: una
 *     nueva entra sola.
 *   · Las reglas son las de WCAG 2.0, 2.1 y 2.2, niveles A y AA. axe no cubre todo WCAG: cero fallos aquí no
 *     es una declaración de conformidad.
 *
 *     npx nx build client-web && npm run verify:screens
 *     npm run verify:screens -- --only=/invoices,settings/users --json=salida.json --shots=carpeta
 *     npm run verify:screens -- --shard=1/2      (cada parte crea su empresa: se lanzan a la vez)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';
import type { Browser, Page } from 'puppeteer';
import { bootApplication, qaCompanySession } from './support/qa-company-session';
import { axeViolations, confirmPassword, enterCompany, openBrowser, openPage, serveClient, settled, takeUntranslated, type AxeViolation } from './support/client-in-browser';
import { fillDemoCompany, type DemoRecords } from './support/demo-company';
import { PHONE, cutAtTheEdge, filePickersOutOfReach, headingOf, headingProblem, type Heading, type ScreenKind } from './support/page-layout';

// Cien pantallas en un minuto desde una sola dirección: el tope por visitante no es lo que se prueba aquí.
process.env.THROTTLE_LIMIT ??= '100000';

const ROOT = process.cwd();
const THEMES = ['light', 'dark'] as const;
/** La puerta de la aplicación: no está en ningún manifiesto, y `--only` la acepta por su nombre. */
const ENTRANCE = '/auth/login';
/** Un registro real para cada ficha que se abre por su identificador. */
const RECORD_SCREENS: Record<string, keyof DemoRecords> = {
  '/invoices/:id': 'invoice',
  '/invoices/:id/edit': 'draftInvoice',
  '/quotes/:id': 'quote',
  '/quotes/:id/edit': 'quote',
  '/contacts/customers/:id/edit': 'customer',
  '/masters/price-lists/:id/edit': 'priceList',
  '/purchasing/requisitions/:id/edit': 'requisition',
  '/purchasing/rfqs/:id': 'rfq',
  '/purchasing/agreements/:id': 'agreement',
  '/purchasing/orders/:id': 'order',
  '/purchasing/orders/:id/edit': 'draftOrder',
  '/purchasing/receipts/:id': 'receipt',
  '/accounts-payable/:id': 'bill',
  '/accounts-payable/:id/edit': 'draftBill',
  '/accounts-payable/payments/:id': 'supplierPayment',
  '/accounts-payable/debit-notes/:id': 'debitNote',
  '/contacts/suppliers/:id/edit': 'supplier',
  '/inventory/products/:id/edit': 'product',
  '/inventory/lots/:id': 'lot',
  '/inventory/adjustments/:id': 'adjustment',
  '/inventory/transfers/:id': 'transfer',
  '/masters/banks/:id/edit': 'bank',
  '/accounting/treasury/bank-accounts/:id/edit': 'bankAccount',
  '/payroll/runs/:id': 'payrollRun',
  '/hcm/employees/:id/edit': 'employee',
  '/accounting/chart-of-accounts/:id/edit': 'account',
  '/accounting/general-ledger/:accountId': 'account',
  '/accounting/journals/:id/edit': 'journal',
  '/accounting/ledgers/:id/edit': 'ledger',
  '/accounting/journal-entries/:id/edit': 'journalEntry',
  '/accounting/recurring-entries/:id': 'recurringEntry',
  '/accounting/entry-templates/:id': 'entryTemplate',
  '/accounting/budgets/:id': 'budget',
  '/accounting/fixed-assets/:id': 'asset',
  '/accounting/fixed-assets/:id/edit': 'asset',
  '/accounting/fixed-assets/:id/capitalization': 'asset',
  '/accounting/fixed-assets/:id/events/new': 'asset',
  '/accounting/fixed-assets/:id/dispose': 'asset',
  '/accounting/fixed-assets/categories/:id': 'assetCategory',
  '/accounting/fixed-assets/categories/:id/revaluation': 'revaluedCategory',
  '/accounting/fixed-assets/depreciation-runs/:id': 'depreciationRun',
  '/reports/relationship-map/:type/:id': 'invoice',
  '/workflows/:id/edit': 'workflow',
  '/workflow-instances/:id': 'workflowRun',
  '/datasheets/:id': 'datasheet',
};
/** Fichas que la empresa de muestra no puede tener, y por qué. Otra sin registro hace fallar la verificación. */
const CANNOT_HAVE: Record<string, string> = {
  '/ai/proposals/:id': 'una propuesta la escribe un agente de IA, y aquí no hay motor de IA',
  '/accounting/audit-adjustments/:id': 'un ajuste propuesto lo escribe el asistente de cierre, con el motor de IA',
};
/** Un aviso, centrado, y un lienzo, con su propia barra. Los demás son ventanas, y empiezan igual. */
const OTHER_KINDS: Record<string, ScreenKind> = {
  '/sales/pos': 'notice',
  '/oauth/consent': 'notice',
  '/reports/relationship-map/:type/:id': 'canvas',
  '/workflows/:id/edit': 'canvas',
  '/workflow-instances/:id': 'canvas',
  '/datasheets/new': 'canvas',
  '/datasheets/:id': 'canvas',
};
interface Screen {
  name: string;
  /** Dirección dentro de la empresa, o `#settings/<sección>`. */
  path: string;
  /** La ruta como la declara su módulo (`/invoices/:id`): con ella se elige una pantalla a mano. */
  route: string;
  kind: ScreenKind;
}
interface Violation extends AxeViolation {
  screen: string;
  path: string;
  theme: string;
}

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

async function screensOf(records: DemoRecords): Promise<{ screens: Screen[]; unopened: string[] }> {
  const { readClientScreens } = (await dynamicImport(join(ROOT, 'tools/verify/support/client-screens.mjs'))) as typeof import('./support/client-screens.mjs');
  const { modulos, ajustes } = readClientScreens(ROOT);
  const screens: Screen[] = [];
  const unopened: string[] = [];
  for (const module of modulos)
    for (const route of module.rutas) {
      const record = RECORD_SCREENS[route.path];
      // Fuera del marco de la empresa, y se mide aparte.
      if (route.path.endsWith('/unauthorized')) continue;
      if (route.path.includes(':') && !record) unopened.push(route.path);
      else screens.push({ name: [module.titulo, route.menuLabel ?? route.titulo].filter(Boolean).join(' › '), path: route.path.replace(':type', 'SALES_INVOICE').replace(/:\w+/, record ? records[record] : ''), route: route.path, kind: OTHER_KINDS[route.path] ?? 'window' });
    }
  for (const section of ajustes) screens.push({ name: `Ajustes › ${section.titulo}`, path: `#settings/${section.id}`, route: `settings/${section.id}`, kind: 'settings' });
  const only = option('only')?.split(',');
  // Una pantalla mal escrita se dice: medir menos de lo pedido y terminar en verde no es una respuesta.
  const unknown = only?.filter((route) => route !== ENTRANCE && !screens.some((screen) => screen.route === route)) ?? [];
  if (unknown.length) throw new Error(`--only pide pantallas que no existen: ${unknown.join(', ')}`);
  const { index, count } = shard();
  const wanted = only ? screens.filter((screen) => only.includes(screen.route)) : screens;
  return { screens: wanted.filter((_screen, position) => position % count === index - 1), unopened };
}

/** `--shard=1/2`: qué parte de las pantallas se mide. Una mal escrita se dice, como `--only`. */
function shard(): { index: number; count: number } {
  const asked = option('shard') ?? '1/1';
  const [index, count] = asked.split('/').map(Number);
  if (!(Number.isInteger(index) && Number.isInteger(count) && index >= 1 && index <= count)) throw new Error(`--shard se escribe «1/2», no «${asked}»`);
  return { index, count };
}
/** Las dos que no salen de ningún manifiesto: se miden una vez, con la primera parte. */
const measuresEntrance = () => option('only')?.split(',').includes(ENTRANCE) ?? shard().index === 1;
/** `import()` sin que TypeScript lo convierta en `require`: el lector es un módulo ES. */
const dynamicImport = new Function('file', 'return import(file)') as (file: string) => Promise<unknown>;

const headings = new Map<string, Heading>();

async function audit(page: Page, screen: Screen): Promise<Violation[]> {
  const found: Violation[] = [];
  for (const theme of THEMES) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // El tema solo cambia los colores: lo demás se mide una vez.
    if (option('shots')) await page.screenshot({ path: `${option('shots')}/${screen.path.replace(/\W+/g, '-').replace(/^-|-$/g, '')}-${theme}.png` as `${string}.png` });
    const violations = await axeViolations(page, theme === 'light' ? undefined : ['color-contrast']);
    found.push(...violations.map((v) => ({ screen: screen.name, path: screen.path, theme, ...v })));
  }
  const unread = await page.evaluate(() =>
    Array.from(document.querySelectorAll('vx-error-state, app-window-reads-notice [role="status"]'))
      .filter((notice) => notice.checkVisibility())
      .map((notice) => (notice.textContent ?? '').replace(/\s+/g, ' ').trim()),
  );
  if (unread.length) found.push({ screen: screen.name, path: screen.path, theme: 'lectura', rule: 'unread', help: 'The screen says it could not read something', nodes: unread.length, example: unread.join('\n      ') });
  const missing = takeUntranslated(page);
  if (missing.length) found.push({ screen: screen.name, path: screen.path, theme: 'textos', rule: 'untranslated', help: 'The screen asks for a text no catalogue has', nodes: missing.length, example: missing.slice(0, 5).join('\n      ') });
  const pickers = await filePickersOutOfReach(page);
  if (pickers.length) found.push({ screen: screen.name, path: screen.path, theme: 'teclado', rule: 'file-picker', help: 'A file cannot be chosen with the keyboard, or the focus is not seen (WCAG 2.1.1, 2.4.7)', nodes: pickers.length, example: pickers.join('\n      ') });
  const heading = await headingOf(page);
  headings.set(screen.path, heading);
  const problem = headingProblem(heading, screen.kind);
  if (problem) found.push({ screen: screen.name, path: screen.path, theme: 'título', rule: 'heading', help: 'Every screen starts the same way (V-16)', nodes: 1, example: problem });
  const shots = option('shots');
  const cut = await cutAtTheEdge(page, shots ? `${shots}/${screenFile(page)}-320.png` : undefined);
  if (cut.length)
    found.push({ screen: screen.name, path: screen.path, theme: '320 px', rule: 'reflow', help: 'Content is cut at 320 px (WCAG 1.4.10)', nodes: cut.length, example: cut.slice(0, 3).join('\n      ') });
  return found;
}

const screenFile = (page: Page) => new URL(page.url()).pathname.replace(/^\/e\/[^/]+/, '').concat(new URL(page.url()).hash).replace(/\W+/g, '-').replace(/^-|-$/g, '');

async function main(): Promise<void> {
  const shots = option('shots');
  if (shots) mkdirSync(shots, { recursive: true });
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'pantallas', 'enterprise');
  const records = await fillDemoCompany(company);
  const { screens, unopened } = await screensOf(records);
  const served = await serveClient(app, option('dist') ?? join(ROOT, 'dist/apps/core/client-web/browser'));
  const violations: Violation[] = [];
  const failures: string[] = [];
  let browser: Browser | undefined;
  try {
    browser = await openBrowser();
    const context = await browser.createBrowserContext();
    const first = await openPage(context);
    if (measuresEntrance()) {
      await first.goto(`${served.url}/es${ENTRANCE}`, { waitUntil: 'domcontentloaded' });
      await first.waitForSelector('input[autocomplete="username"]', { timeout: 60_000 });
      await settled(first);
      violations.push(...(await audit(first, { name: 'Inicio de sesión', path: `/es${ENTRANCE}`, route: '', kind: 'notice' })));
    }
    const base = await enterCompany(first, served.url, company.email);
    if (measuresEntrance()) {
      const refused: Screen = { name: 'Acceso denegado', path: '/unauthorized', route: '', kind: 'notice' };
      await first.goto(`${served.url}/unauthorized?url=${encodeURIComponent('/payroll/runs')}`, { waitUntil: 'domcontentloaded' });
      await first.waitForSelector('h1');
      await settled(first);
      violations.push(...(await audit(first, refused)));
    }

    const queue = [...screens];
    const work = async (page: Page) => {
      for (let screen = queue.shift(); screen; screen = queue.shift()) {
        try {
          await page.goto('about:blank');
          await page.goto(`${base}${screen.path.startsWith('#') ? '/overview' : ''}${screen.path}`, { waitUntil: 'domcontentloaded' });
          await page.waitForSelector(screen.path.startsWith('#') ? '[role="dialog"]' : 'nav.rail', { timeout: 30_000 });
          await settled(page);
          await confirmPassword(page);
          const refused = await page.evaluate(() => /\/(unauthorized|unavailable|auth)\b/.test(location.pathname));
          if (refused) failures.push(`${screen.name} (${screen.path}) no se abrió: ${new URL(page.url()).pathname}`);
          else violations.push(...(await audit(page, screen)));
        } catch (error) {
          failures.push(`${screen.name} (${screen.path}): ${(error as Error).message.split('\n')[0]}`);
        }
      }
    };
    const tabs = Math.max(1, Math.min(4, cpus().length - 1));
    await Promise.all([work(first), ...(await Promise.all(Array.from({ length: tabs - 1 }, () => openPage(context)))).map(work)]);
  } finally {
    await browser?.close();
    await served.close();
    await app.close();
  }

  const json = option('json');
  if (json) writeFileSync(json, JSON.stringify({ screens: screens.length, violations, failures, headings: Object.fromEntries(headings) }, null, 1));
  for (const path of unopened)
    if (CANNOT_HAVE[path]) console.log(`No se abre ${path}: ${CANNOT_HAVE[path]}.`);
    else failures.push(`${path} no tiene registro de muestra: créalo en support/demo-company.ts y nómbralo en RECORD_SCREENS.`);
  const byRule = new Map<string, Violation[]>();
  for (const v of violations) byRule.set(`${v.rule} · ${v.help}`, [...(byRule.get(`${v.rule} · ${v.help}`) ?? []), v]);
  for (const [rule, list] of byRule) {
    console.error(`\n✗ ${rule}: ${list.reduce((sum, v) => sum + v.nodes, 0)} elementos en ${new Set(list.map((v) => v.screen)).size} pantallas`);
    for (const v of list.slice(0, 12)) console.error(`  ${v.screen} (${v.path}) [${v.theme}] ${v.nodes}\n      ${v.example}`);
  }
  for (const failure of failures) console.error(`✗ ${failure}`);
  if (violations.length || failures.length) process.exit(1);
  console.log(`Correcto: ${screens.length + (measuresEntrance() ? 2 : 0)} pantallas abiertas en claro y oscuro, cero fallos de axe, el mismo comienzo y nada cortado a ${PHONE} px.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
