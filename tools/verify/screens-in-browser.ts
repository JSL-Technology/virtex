/**
 * Cada pantalla del producto, abierta en un navegador de verdad: ninguna falla axe, en claro ni en oscuro.
 *
 * El lector estático (`accessible-names`), el contraste de los tokens (`lint:contrast`) y las pruebas de
 * los componentes miran piezas. Aquí se mira lo que recibe una persona: la aplicación compilada, con la API y
 * la base de datos, en una empresa QA con un registro en cada lista (auditoría de responsabilidades, V-15).
 *
 *   · Las pantallas salen de donde se declaran —los manifiestos de módulo y el registro de Ajustes—: una
 *     nueva entra sola.
 *   · Las reglas son las de WCAG 2.0, 2.1 y 2.2, niveles A y AA. axe no cubre todo WCAG: cero fallos aquí no
 *     es una declaración de conformidad.
 *
 *     npx nx build client-web && npm run verify:screens
 *     npm run verify:screens -- --only=/invoices,settings/users --json=salida.json --shots=carpeta
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';
import type { Browser, BrowserContext, Page } from 'puppeteer';
import { bootApplication, qaCompanySession, QA_OWNER_PASSWORD } from './support/qa-company-session';
import { openBrowser, serveClient } from './support/client-in-browser';
import { fillDemoCompany, type DemoRecords } from './support/demo-company';

// Cien pantallas en un minuto desde una sola dirección: el tope por visitante no es lo que se prueba aquí.
process.env.THROTTLE_LIMIT ??= '100000';

const ROOT = process.cwd();
const AXE = require.resolve('axe-core/axe.min.js');
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const THEMES = ['light', 'dark'] as const;
/** Un registro real para cada ficha que se abre por su identificador. */
const RECORD_SCREENS: Record<string, keyof DemoRecords> = {
  '/invoices/:id': 'invoice',
  '/invoices/:id/edit': 'draftInvoice',
  '/quotes/:id': 'quote',
  '/quotes/:id/edit': 'quote',
  '/contacts/customers/:id/edit': 'customer',
  '/masters/price-lists/:id/edit': 'priceList',
  '/purchasing/requisitions/:id/edit': 'requisition',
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
  '/accounting/fixed-assets/categories/:id/revaluation': 'assetCategory',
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
/** Lo que axe señala dentro de una pieza ajena que lo hace a propósito. Con su motivo, y solo ahí. */
const THIRD_PARTY: { rules: string[]; inside: string; because: string }[] = [
  {
    rules: ['aria-required-children', 'scrollable-region-focusable'],
    inside: '.handsontable',
    because: 'la cuadrícula se recorre con las flechas desde su celda activa: la biblioteca deja su marco con tabindex="-1" y role="presentation" a propósito, y dibuja sus cabeceras en capas superpuestas',
  },
];

interface Screen {
  name: string;
  /** Dirección dentro de la empresa, o `#settings/<sección>`. */
  path: string;
}
interface Violation {
  screen: string;
  path: string;
  theme: string;
  rule: string;
  help: string;
  nodes: number;
  example: string;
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
      else screens.push({ name: [module.titulo, route.menuLabel ?? route.titulo].filter(Boolean).join(' › '), path: route.path.replace(':type', 'invoice').replace(/:\w+/, record ? records[record] : '') });
    }
  for (const section of ajustes) screens.push({ name: `Ajustes › ${section.titulo}`, path: `#settings/${section.id}` });
  const only = option('only')?.split(',');
  return { screens: only ? screens.filter((s) => only.some((o) => s.path === o || s.path === `#${o}`)) : screens, unopened };
}
/** `import()` sin que TypeScript lo convierta en `require`: el lector es un módulo ES. */
const dynamicImport = new Function('file', 'return import(file)') as (file: string) => Promise<unknown>;

/** Quieta: sin peticiones en curso, sin indicador de carga y con sus fuentes. */
async function settled(page: Page): Promise<void> {
  await page.waitForNetworkIdle({ idleTime: 350, concurrency: 1, timeout: 15_000 }).catch(() => undefined);
  await page
    .waitForFunction(() => !document.querySelector('vx-spinner, .skeleton, [aria-busy="true"]'), { timeout: 8_000 })
    .catch(() => undefined);
}

async function signIn(page: Page, url: string, email: string): Promise<string> {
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

/** Una pestaña lista para medir: sin animaciones, para no medir un color a medio camino. */
async function openPage(context: BrowserContext): Promise<Page> {
  // Una ventana por página: el navegador congela las pestañas que no están delante.
  const page = await context.newPage({ type: 'window' });
  await page.emulateFocusedPage(true);
  await page.setViewport({ width: 1440, height: 900 });
  await page.setBypassCSP(true);
  await page.evaluateOnNewDocument(() => {
    const still = document.createElement('style');
    still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.documentElement?.append(still);
    addEventListener('DOMContentLoaded', () => document.head.append(still));
  });
  return page;
}

async function audit(page: Page, screen: Screen): Promise<Violation[]> {
  const found: Violation[] = [];
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: AXE });
  for (const theme of THEMES) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // El tema solo cambia los colores: lo demás se mide una vez.
    if (option('shots')) await page.screenshot({ path: `${option('shots')}/${screen.path.replace(/\W+/g, '-').replace(/^-|-$/g, '')}-${theme}.png` as `${string}.png` });
    const run = theme === 'light' ? { type: 'tag', values: RULES } : { type: 'rule', values: ['color-contrast'] };
    const violations = await page.evaluate(async (runOnly, thirdParty) => {
      const axe = (window as unknown as { axe: { run(root: Document, options: unknown): Promise<{ violations: AxeViolation[] }> } }).axe;
      interface AxeViolation { id: string; help: string; nodes: { target: unknown[]; html: string; failureSummary?: string }[] }
      const theirs = (rule: string, target: unknown[]) =>
        thirdParty.some((piece) => piece.rules.includes(rule) && document.querySelector(String(target[0]))?.closest(piece.inside));
      const violations = (await axe.run(document, { runOnly, resultTypes: ['violations'] })).violations
        .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !theirs(v.id, n.target)) }))
        .filter((v) => v.nodes.length);
      return violations.map((v) => ({
        rule: v.id,
        help: v.help,
        nodes: v.nodes.length,
        example: v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')}  ${(n.failureSummary ?? '').replace(/\s+/g, ' ').match(/contrast of [\d.]+[^)]*\)/)?.[0] ?? n.html.slice(0, 140)}`)
          .join('\n      '),
      }));
    }, run, THIRD_PARTY);
    found.push(...violations.map((v) => ({ screen: screen.name, path: screen.path, theme, ...v })));
  }
  return found;
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'pantallas', 'enterprise');
  const records = await fillDemoCompany(company);
  const [owner] = await company.query<{ email: string }>(`SELECT u.email FROM users u JOIN user_organizations m ON m.user_id = u.id WHERE m.organization_id = $1`, [company.organizationId]);
  const { screens, unopened } = await screensOf(records);
  const served = await serveClient(app, option('dist') ?? join(ROOT, 'dist/apps/core/client-web/browser'));
  const violations: Violation[] = [];
  const failures: string[] = [];
  let browser: Browser | undefined;
  try {
    browser = await openBrowser();
    const context = await browser.createBrowserContext();
    const first = await openPage(context);
    if (!option('only')) {
      await first.goto(`${served.url}/es/auth/login`, { waitUntil: 'domcontentloaded' });
      await first.waitForSelector('input[autocomplete="username"]', { timeout: 60_000 });
      await settled(first);
      violations.push(...(await audit(first, { name: 'Inicio de sesión', path: '/es/auth/login' })));
    }
    const base = await signIn(first, served.url, owner.email);
    if (!option('only')) {
      const refused = { name: 'Acceso denegado', path: '/unauthorized' };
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
  if (json) writeFileSync(json, JSON.stringify({ screens: screens.length, violations, failures }, null, 1));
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
  console.log(`Correcto: ${screens.length + (option('only') ? 0 : 2)} pantallas abiertas en claro y oscuro, cero fallos de axe.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
