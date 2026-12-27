/**
 * El armazón del ERP en un teléfono de 320 px, manejado solo con el teclado, en un navegador de verdad.
 *
 * Un teléfono de 390 px dejaba el menú de la cuenta fuera de la ventana —no se podía cerrar la sesión—, el
 * buscador desaparecía y el menú plegado seguía recibiendo el foco (auditoría de responsabilidades, V-25).
 * 320 px es el ancho de WCAG 1.4.10, y lo que mide una ventana de 1280 con la página al 400 %.
 *
 *   · Nada de la barra queda fuera de la ventana, y el foco nunca va a donde no se ve.
 *   · Con el teclado: se busca, se cambia de pantalla, se vuelve a la de antes, se abre el asistente y una
 *     sección de Ajustes, se cambia de empresa y se cierra la sesión.
 *   · Cada cosa que se abre pasa axe, y al cerrarse devuelve el foco.
 *
 *     npx nx build client-web && npm run verify:phone
 *     npm run verify:phone -- --shots=carpeta
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'puppeteer';
import { DataSource } from 'typeorm';
import { bootApplication, qaCompanySession } from './support/qa-company-session';
import { axeViolations, enterCompany, openBrowser, openPage, serveClient, settled } from './support/client-in-browser';

const WIDTH = 320;
// La ventana, y no cualquier `role="dialog"`: el armazón tiene otros, cerrados y sin dibujar.
const SETTINGS = '.vx-dialog__panel';
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const failures: string[] = [];
function check(what: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failures.push(what);
}

interface Stop {
  name: string;
  /** Lo que ve quien llega hasta ahí: nada, si está fuera de la ventana o tapado. */
  seen: boolean;
  matches: boolean;
}

/** Dónde está el foco, y si se ve. */
const focused = (page: Page, selector: string): Promise<Stop> =>
  page.evaluate((wanted) => {
    const active = document.activeElement as HTMLElement;
    // El selector de archivo del navegador no se dibuja: se ve su etiqueta, y es ella la que enseña el foco.
    const label = active.matches('input[type="file"]') ? (active as HTMLInputElement).labels?.[0] : undefined;
    const element = label && getComputedStyle(label).outlineStyle !== 'none' ? label : active;
    // Un control que solo aparece al recibir el foco («Saltar al contenido») necesita su instante.
    const box = element.getBoundingClientRect();
    const middle = document.elementFromPoint(Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1), Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1));
    const inside = box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight && box.left >= -1 && box.right <= innerWidth + 1;
    return {
      name: (element.getAttribute('aria-label') || element.innerText || element.tagName).replace(/\s+/g, ' ').trim().slice(0, 40),
      seen: element === document.body || (inside && element.checkVisibility({ visibilityProperty: true }) && !!middle && (element.contains(middle) || middle.contains(element))),
      matches: !!element.closest(wanted),
    };
  }, selector);

/** Pulsa Tab hasta llegar a `selector` (y a lo que diga `name`). Devuelve si se llegó; lo que no se veía por el camino queda anotado. */
async function tabTo(page: Page, selector: string, unseen: Set<string>, name = /(?:)/, limit = 60): Promise<boolean> {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const stop = await focused(page, selector);
    if (!stop.seen) unseen.add(stop.name);
    if (stop.matches && name.test(stop.name)) return true;
  }
  return false;
}

async function main(): Promise<void> {
  const shots = option('shots');
  if (shots) mkdirSync(shots, { recursive: true });
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'telefono', 'enterprise');
  const other = await qaCompanySession(app, 'otraempresa', 'enterprise', 'DO', { besideOthers: true });
  // La misma persona, en las dos empresas y con el mismo oficio en la segunda.
  const ds = app.get(DataSource);
  const [person] = await ds.query(`SELECT id FROM users WHERE email = $1`, [company.email]);
  await ds.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [person.id, other.organizationId]);
  await ds.query(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT $1, ur.role_id FROM user_roles ur JOIN users u ON u.id = ur.user_id JOIN roles r ON r.id = ur.role_id WHERE u.email = $2 AND r.organization_id = $3`,
    [person.id, other.email, other.organizationId],
  );
  const customer = await company.call('POST', '/api/v1/customers', { companyName: 'QA-Panadería del teléfono', country: 'DO' });
  if (customer.statusCode >= 400) throw new Error(`No se creó el cliente de muestra: ${customer.body}`);

  const served = await serveClient(app, option('dist') ?? join(process.cwd(), 'dist/apps/core/client-web/browser'));
  const browser = await openBrowser();
  const page = await openPage(await browser.createBrowserContext(), { width: WIDTH, height: 640, isMobile: true, hasTouch: true });
  const unseen = new Set<string>();
  let shot = 0;
  const look = async (name: string): Promise<void> => {
    await settled(page);
    const folder = option('shots');
    if (folder) await page.screenshot({ path: `${folder}/${String(++shot).padStart(2, '0')}-${name}.png` as `${string}.png` });
    const violations = await axeViolations(page);
    check(`${name}: axe`, violations.length === 0, violations.map((v) => `${v.rule} — ${v.example}`).join(' | '));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`${name}: nada se sale de los ${WIDTH} px`, wide <= WIDTH, `la página mide ${wide}`);
  };
  const press = async (key: 'Enter' | 'Escape' | 'Space'): Promise<void> => {
    await page.keyboard.press(key);
    await settled(page);
  };

  try {
    const base = await enterCompany(page, served.url, company.email);
    await page.goto(`${base}/invoices`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('app-status-bar');
    await look('pantalla');

    const lost = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('header.main-topbar :is(button, a, input)'))
        // La marca se retira a propósito en el teléfono más estrecho: al inicio se llega por el menú.
        .filter((control) => !control.matches('.topbar-brand'))
        .map((control) => ({ name: control.getAttribute('aria-label') ?? control.innerText.trim(), box: control.getBoundingClientRect() }))
        .filter(({ box }) => box.width === 0 || box.left < 0 || box.right > innerWidth)
        .map(({ name }) => name),
    );
    check('Todo lo de la barra superior está dentro de la ventana', lost.length === 0, lost.join(', '));
    const covered = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll<HTMLElement>('header.main-topbar :is(button, a, input)'))
        .filter((control) => control.checkVisibility())
        .map((control) => ({ name: control.getAttribute('aria-label') ?? control.innerText.trim(), box: control.getBoundingClientRect() }));
      return boxes.flatMap((one, i) =>
        boxes.slice(i + 1)
          .filter((other) => Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left) > 1)
          .map((other) => `${one.name} y ${other.name}`),
      );
    });
    check('Ningún control de la barra pisa a otro', covered.length === 0, covered.join(', '));

    // ── Buscar ──
    check('Con el teclado se llega a buscar', await tabTo(page, 'app-global-search', unseen));
    await press('Enter');
    check('Buscar abre un campo con el cursor dentro', (await focused(page, 'app-global-search input')).matches);
    await page.keyboard.type('Panadería');
    await page.waitForSelector('app-global-search .result', { timeout: 15_000 });
    await look('buscar');
    await press('Escape');
    check('Escape cierra los resultados y deja el cursor en el campo', (await focused(page, 'app-global-search input')).matches && !(await page.$('app-global-search .results')));
    await press('Escape');
    check('Otro Escape devuelve la barra, con el foco en «buscar»', (await focused(page, 'app-global-search button')).matches && !(await page.$('app-global-search input')));

    // ── El menú ──
    await page.focus('header.main-topbar button[aria-controls="navigation"]');
    await press('Enter');
    check('El menú se abre con el foco dentro', (await focused(page, '#navigation')).matches);
    await look('menu');
    const outside: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const stop = await focused(page, '#navigation');
      if (!stop.seen) unseen.add(stop.name);
      // Al terminar el menú el foco pasa por el propio navegador, que aquí es el `body`.
      if (!stop.matches && !(await page.evaluate(() => document.activeElement === document.body))) outside.push(stop.name);
    }
    check('Con el menú abierto, el foco no sale de él', outside.length === 0, outside.join(', '));
    await press('Escape');
    check('Escape cierra el menú y devuelve el foco a su botón', (await focused(page, 'button[aria-controls="navigation"][aria-expanded="false"]')).matches);

    await press('Enter');
    check('Con el teclado se llega a otra pantalla', await tabTo(page, '#navigation nav.sidebar a[href$="/quotes"]', unseen));
    await press('Enter');
    await page.waitForFunction(() => location.pathname.endsWith('/quotes'), { timeout: 15_000 });
    check('Al elegir pantalla el menú se cierra y el foco va a ella', (await focused(page, '#main-content')).matches && !(await page.$('.drawer-backdrop')));

    // ── Volver a otra pestaña: la franja no cabe, y sin esto la pantalla anterior no se recuperaba ──
    const tabs = 'header.main-topbar button[aria-label^="Ver las pestañas"]';
    await page.focus('header.main-topbar');
    check('Con el teclado se llega a las pestañas abiertas', await tabTo(page, tabs, unseen));
    await press('Enter');
    check('Se abren con el foco dentro', (await focused(page, 'app-tab-search-panel')).matches);
    await look('pestanas');
    const hidden = await page.$$eval('app-tab-search-panel .tsp__close', (buttons) => buttons.filter((button) => getComputedStyle(button).opacity !== '1').length);
    check('Con el dedo se ve cómo cerrar cada una', hidden === 0, `${hidden} botones invisibles`);
    await press('Escape');
    check('Escape las cierra y devuelve el foco a su botón', (await focused(page, tabs)).matches && !(await page.$('app-tab-search-panel')));
    await press('Enter');
    // El panel se abre con el foco en sí mismo, para que el teclado del teléfono no tape la lista.
    await tabTo(page, 'app-tab-search-panel input', unseen);
    await page.keyboard.type('/invoices');
    await settled(page);
    check('Con el teclado se llega a la pantalla de antes', await tabTo(page, 'app-tab-search-panel .tsp__row:not(.is-active) .tsp__row-main', unseen));
    await press('Enter');
    await page.waitForFunction(() => location.pathname.endsWith('/invoices'), { timeout: 15_000 }).then(
      () => check('Y se vuelve a ella', true),
      () => check('Y se vuelve a ella', false, page.url()),
    );

    // ── El asistente y los Ajustes, desde el menú de la cuenta ──
    const account = async (name: RegExp): Promise<boolean> => {
      await page.focus('.user-menu-trigger');
      await press('Enter');
      const reached = await tabTo(page, '.dropdown-item', unseen, name);
      await press('Enter');
      return reached;
    };
    check('Con el teclado se llega al asistente', await account(/asistente/i));
    await page.waitForSelector('app-copilot-panel section', { visible: true });
    await look('asistente');
    check('El asistente se abre con el foco dentro', (await focused(page, 'app-copilot-panel')).matches);
    await press('Escape');
    check('Escape lo cierra y devuelve el foco a la cuenta', (await focused(page, '.user-menu-trigger')).matches && !(await page.$('app-copilot-panel section')));

    check('Con el teclado se llega a Ajustes', await account(/configuración/i));
    await page.waitForSelector(SETTINGS, { visible: true });
    await look('ajustes');
    check('Se abre en el índice, con el foco dentro', (await focused(page, `${SETTINGS} .nav-link`)).matches);
    check('Con el teclado se llega a una sección', await tabTo(page, `${SETTINGS} .nav-link`, unseen, /sucursales|empresa/i));
    await press('Enter');
    await look('seccion');
    check('Al elegirla se va el índice y el foco va a su título', (await focused(page, '#settings-section-title')).matches && !(await page.evaluate(() => document.querySelector('.sm-sidebar')?.checkVisibility() ?? false)));
    check('Con el teclado se vuelve al índice', await tabTo(page, '.sm-back', unseen));
    await press('Enter');
    check('El índice vuelve, con el foco en la sección de la que se viene', (await focused(page, `${SETTINGS} .nav-link.active`)).matches);
    await press('Escape');
    check('Escape cierra Ajustes y devuelve el foco a la cuenta', (await focused(page, '.user-menu-trigger')).matches && !(await page.$(SETTINGS)));

    // ── Cambiar de empresa ──
    await page.focus('header.main-topbar button[aria-controls="navigation"]');
    await press('Enter');
    check('Con el teclado se llega a las empresas', await tabTo(page, 'app-company-switcher .switcher-trigger', unseen));
    await press('Enter');
    await look('empresas');
    await press('Escape');
    check('Escape cierra la lista de empresas y no el menú', (await focused(page, '#navigation .switcher-trigger')).matches && !(await page.$('.switcher-dropdown')));
    await press('Enter');
    check('Con el teclado se llega a la otra empresa', await tabTo(page, 'app-company-switcher .org-item:not([aria-current])', unseen));
    await press('Enter');
    await page.waitForFunction((was) => /\/e\//.test(location.pathname) && !location.pathname.startsWith(was), { timeout: 20_000 }, new URL(base).pathname);
    check('Se cambia de empresa', true);
    await settled(page);

    // ── Cerrar la sesión ──
    await page.focus('header.main-topbar');
    check('Con el teclado se llega a la cuenta', await tabTo(page, '.user-menu-trigger', unseen));
    await press('Enter');
    await look('cuenta');
    check('Y a «Cerrar sesión»', await tabTo(page, '.logout-item', unseen));
    await press('Enter');
    await page.waitForFunction(() => /\/auth\/login/.test(location.pathname), { timeout: 20_000 }).then(
      () => check('Se cierra la sesión', true),
      () => check('Se cierra la sesión', false, page.url()),
    );
    check('El foco nunca fue a donde no se ve', unseen.size === 0, [...unseen].join(' · '));
  } finally {
    await browser.close();
    await served.close();
    await app.close();
  }
  if (failures.length) {
    console.error(`\n✗ ${failures.length} comprobación(es) fallan a ${WIDTH} px.`);
    process.exit(1);
  }
  console.log(`\nCorrecto: a ${WIDTH} px y con el teclado se busca, se navega, se cambia de empresa y se cierra la sesión.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
