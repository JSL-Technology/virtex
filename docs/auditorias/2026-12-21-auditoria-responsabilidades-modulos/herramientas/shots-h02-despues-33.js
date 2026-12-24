/**
 * Auditoría #33 — capturas en vivo tras corregir H-02 (el lector veía acciones de gestión).
 * Navegador real contra el cliente en :4200 y la API en :3000, con los datos QA- de seed-33.ts.
 * Marca en verde lo que ahora es correcto, para compararlo con 06/07/08 (marcas rojas).
 */
const { chromium } = require('playwright');
const fs = require('fs');

const DIR = process.env.AUDITORIA_DIR || require('path').join(require('os').tmpdir(), 'auditoria-33');
const SHOTS = `${DIR}/shots`;
fs.mkdirSync(SHOTS, { recursive: true });
const company = JSON.parse(fs.readFileSync(`${DIR}/company.json`, 'utf8'));
const owner = company.people.find((p) => p.email.startsWith('qa-docs33'));
const reader = company.people.find((p) => p.email.startsWith('qa-lectordocs'));
const log = [];
const note = (line) => {
  log.push(line);
  console.log(line);
};

async function signIn(browser, email, password) {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO' });
  const page = await context.newPage();
  await page.goto('http://localhost:4200/es/auth/login');
  await page.locator('input[autocomplete="username"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/e\//, { timeout: 90000 });
  const base = page.url().replace(/(\/e\/[^/]+).*/, '$1');
  return { context, page, base };
}

/** Recuadra un elemento y le pone una etiqueta; verde = correcto tras la corrección. */
async function mark(locator, label, color = '#079455') {
  await locator.evaluate(
    (el, [text, c]) => {
      el.style.outline = `3px solid ${c}`;
      el.style.outlineOffset = '2px';
      if (!text) return;
      const tag = document.createElement('span');
      tag.textContent = text;
      tag.setAttribute('data-qa33-tag', '');
      Object.assign(tag.style, {
        position: 'absolute', zIndex: 99999, background: c, color: '#fff', font: '600 11px/1.3 system-ui, sans-serif',
        padding: '2px 6px', borderRadius: '4px', pointerEvents: 'none', whiteSpace: 'nowrap', left: '0px', top: '0px',
      });
      document.body.appendChild(tag);
      const box = el.getBoundingClientRect();
      const width = tag.getBoundingClientRect().width;
      const left = Math.min(box.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - width - 8);
      tag.style.left = `${Math.max(4, left)}px`;
      tag.style.top = `${Math.max(4, box.top + window.scrollY - 20)}px`;
    },
    [label, color],
  );
}

async function openRepository(page, base) {
  await page.goto(`${base}/documents/repository`);
  await page.getByText('QA-33 membrete de factura.pdf').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
}

/** Lo que el lector tiene a la vista: botones de la barra y de la fila, y el tipo como control o texto. */
async function inventory(page, rowText) {
  const visible = async (locator) => {
    const n = await locator.count();
    let shown = 0;
    for (let i = 0; i < n; i++) if (await locator.nth(i).isVisible()) shown++;
    return shown;
  };
  const row = page.locator('tr', { hasText: rowText }).first();
  return {
    nuevaCarpeta: await visible(page.getByText('Nueva carpeta', { exact: true })),
    subirArchivo: await visible(page.locator('label.upload-label')),
    selectorTipo: await visible(row.locator('select')),
    tipoComoTexto: (await row.locator('.template-type').count()) ? (await row.locator('.template-type').innerText()).trim() : null,
    botonesDeFilaVisibles: await visible(row.locator('.row-actions button')),
    etiquetasDeBotones: await row.locator('.row-actions button').evaluateAll((els) =>
      els.filter((b) => !b.hidden).map((b) => b.getAttribute('aria-label')),
    ),
  };
}

(async () => {
  const browser = await chromium.launch();

  // ── Lector: solo documents:view ─────────────────────────────────────────────────────────────
  const rd = await signIn(browser, reader.email, 'QaMiembro!2026');
  await openRepository(rd.page, rd.base);
  const rpage = rd.page;
  const rowText = 'QA-33 membrete de factura.pdf';
  const seen = await inventory(rpage, rowText);
  note(`Lector, vista Archivos, tras la corrección: ${JSON.stringify(seen)}`);
  const row = rpage.locator('tr', { hasText: rowText }).first();
  await mark(rpage.locator('vx-list-shell').first().locator('header, .ls__toolbar').first(), 'Sin «Nueva carpeta» ni «Subir archivo»: el lector no tiene documents:manage');
  await mark(row.locator('.template-type'), 'Tipo como texto');
  await mark(row.locator('.row-actions'), 'Solo «Descargar»');
  await rpage.screenshot({ path: `${SHOTS}/06b-lector-tras-la-correccion.png` });

  // Vista Plantillas: sin «Subir como».
  await rpage.getByRole('tab', { name: /Plantillas/ }).click();
  await rpage.waitForTimeout(1500);
  const subirComo = await rpage.getByText('Subir como', { exact: false }).count();
  const subirComoVisible = subirComo ? await rpage.getByText('Subir como', { exact: false }).first().isVisible() : false;
  note(`Lector, vista Plantillas: «Subir como» visible = ${subirComoVisible}; «Subir archivo» visible = ${await rpage.locator('label.upload-label').isVisible()}`);
  await rd.context.close();

  // ── Propietario: conserva todas las acciones (no regresión) ─────────────────────────────────
  const own = await signIn(browser, owner.email, 'QaVerificador!2026');
  await openRepository(own.page, own.base);
  const opage = own.page;
  const ownerSeen = await inventory(opage, rowText);
  note(`Propietario, vista Archivos: ${JSON.stringify(ownerSeen)}`);
  const orow = opage.locator('tr', { hasText: rowText }).first();
  await mark(opage.getByText('Nueva carpeta', { exact: true }), '');
  await mark(opage.locator('label.upload-label'), 'Quien tiene documents:manage conserva sus acciones');
  await mark(orow.locator('select'), 'Tipo editable');
  await mark(orow.locator('.row-actions'), 'Descargar, renombrar y borrar');
  await opage.screenshot({ path: `${SHOTS}/06c-gestor-conserva-las-acciones.png` });
  await own.context.close();

  await browser.close();
  fs.writeFileSync(`${DIR}/shots-h02-despues-flow.txt`, `${log.join('\n')}\n`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
