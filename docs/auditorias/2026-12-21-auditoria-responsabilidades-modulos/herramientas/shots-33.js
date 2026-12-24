/**
 * Auditoría #33 — capturas en vivo del repositorio de archivos y de la factura reimpresa.
 * Navegador real contra el cliente en :4200 y la API en :3000, con datos QA- sembrados por seed-33.ts.
 */
const { chromium } = require('playwright');
const fs = require('fs');

const DIR = process.env.AUDITORIA_DIR || require('path').join(require('os').tmpdir(), 'auditoria-33');
const SHOTS = `${DIR}/shots`;
fs.mkdirSync(SHOTS, { recursive: true });
const company = JSON.parse(fs.readFileSync(`${DIR}/company.json`, 'utf8'));
const owner = company.people.find((p) => p.email.startsWith('qa-docs33'));
const reader = company.people.find((p) => p.email.startsWith('qa-lectordocs'));
const CLAMD_PID = Number(process.argv[2]);
// La cadena de prueba EICAR, armada en tiempo de ejecución como en malware-samples.ts.
const EICAR = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''), 'ascii');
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

/** Recuadra en rojo un elemento y le pone una etiqueta, para que la captura señale el problema. */
async function mark(locator, label) {
  await locator.evaluate((el, text) => {
    el.style.outline = '3px solid #d92d20';
    el.style.outlineOffset = '2px';
    if (!text) return;
    const tag = document.createElement('span');
    tag.textContent = text;
    tag.setAttribute('data-qa33-tag', '');
    Object.assign(tag.style, {
      position: 'absolute', zIndex: 99999, background: '#d92d20', color: '#fff', font: '600 11px/1.3 system-ui, sans-serif',
      padding: '2px 6px', borderRadius: '4px', pointerEvents: 'none', whiteSpace: 'nowrap', left: '0px', top: '0px',
    });
    document.body.appendChild(tag);
    const box = el.getBoundingClientRect();
    const width = tag.getBoundingClientRect().width;
    // Dentro de la ventana: una etiqueta junto al borde derecho se alinea por la derecha.
    const left = Math.min(box.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - width - 8);
    tag.style.left = `${Math.max(4, left)}px`;
    tag.style.top = `${Math.max(4, box.top + window.scrollY - 20)}px`;
  }, label);
}

async function clearMarks(page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-qa33-tag]').forEach((el) => el.remove());
    document.querySelectorAll('*').forEach((el) => {
      if (el.style && el.style.outline.includes('rgb(217, 45, 32)')) el.style.outline = '';
    });
  });
}

async function openRepository(page, base) {
  await page.goto(`${base}/documents/repository`);
  await page.getByText('QA-33 membrete de factura.pdf').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
}

async function toastText(page, timeout = 45000) {
  const toast = page.locator('app-toast').last();
  await toast.waitFor({ timeout });
  await page.waitForTimeout(500);
  return (await toast.innerText()).replace(/\s+/g, ' ').trim();
}

async function dismissToasts(page) {
  await page.evaluate(() => document.querySelectorAll('app-toast').forEach((el) => el.remove()));
}

(async () => {
  const browser = await chromium.launch();

  // ── Propietario ─────────────────────────────────────────────────────────────────────────────
  const own = await signIn(browser, owner.email, 'QaVerificador!2026');
  await openRepository(own.page, own.base);
  const page = own.page;

  // 1. Menú, título y pestaña con tres nombres distintos, y la columna «Tipo» en la vista Archivos.
  const menuItem = page.getByText('Todos los documentos', { exact: true }).first();
  if (await menuItem.count()) await mark(menuItem, 'Menú: «Todos los documentos»');
  const heading = page.getByText('Repositorio de archivos', { exact: true }).first();
  if (await heading.count()) await mark(heading, 'Título: «Repositorio de archivos»');
  const tab = page.getByText('Repositorio de documentos', { exact: true }).first();
  if (await tab.count()) await mark(tab, 'Pestaña: «Repositorio de documentos»');
  const typeHeader = page.locator('th', { hasText: 'Tipo' }).first();
  if (await typeHeader.count()) await mark(typeHeader, 'Columna «Tipo» en la vista de archivos');
  note(`Propietario: menú ${await menuItem.count()}, título ${await heading.count()}, pestaña ${await tab.count()}`);
  await page.screenshot({ path: `${SHOTS}/01-archivos-tres-nombres-y-columna-tipo.png` });
  await clearMarks(page);

  // 2. La carpeta «Plantillas» que el servidor crea por nombre, y la vista Plantillas.
  const templatesFolder = page.locator('tr', { hasText: 'Plantillas' }).first();
  if (await templatesFolder.count()) await mark(templatesFolder.locator('td').first(), 'Carpeta creada por el servidor al subir desde «Plantillas»');
  const letterheadRow = page.locator('tr', { hasText: 'QA-33 membrete de factura.pdf' }).first();
  await mark(letterheadRow.locator('select'), 'Marcado «Factura»: nada lo lee');
  await page.screenshot({ path: `${SHOTS}/02-archivos-carpeta-plantillas-y-etiqueta-factura.png` });
  await clearMarks(page);

  await page.getByRole('tab', { name: 'Plantillas' }).click();
  await page.getByText('QA-33 modelo de cotización.pdf').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/03-vista-plantillas.png` });
  await page.getByRole('tab', { name: 'Archivos' }).click();
  await page.waitForTimeout(800);

  // 3. Archivo con la cadena de prueba EICAR → 422 «contiene software malicioso».
  await page.locator('input[type="file"]').setInputFiles({ name: 'QA-33 prueba EICAR.txt', mimeType: 'text/plain', buffer: EICAR });
  note(`EICAR: ${await toastText(page)}`);
  await page.screenshot({ path: `${SHOTS}/04-subida-eicar-rechazada-422.png` });
  await dismissToasts(page);

  // 4. Escáner sin respuesta (clamd detenido con SIGSTOP) → 503 «no se puede revisar ahora».
  process.kill(CLAMD_PID, 'SIGSTOP');
  try {
    await page.locator('input[type="file"]').setInputFiles({
      name: 'QA-33 acta limpia.txt', mimeType: 'text/plain', buffer: Buffer.from('QA-33: acta limpia.\n'),
    });
    note(`Escáner detenido: ${await toastText(page, 60000)}`);
    await page.screenshot({ path: `${SHOTS}/05-escaner-sin-respuesta-503.png` });
  } finally {
    process.kill(CLAMD_PID, 'SIGCONT');
  }
  await dismissToasts(page);
  await own.context.close();

  // ── Lector: solo documents:view ─────────────────────────────────────────────────────────────
  const rd = await signIn(browser, reader.email, 'QaMiembro!2026');
  await openRepository(rd.page, rd.base);
  const rpage = rd.page;
  const newFolder = rpage.getByText('Nueva carpeta', { exact: true });
  // count() cuenta el elemento aunque appRequires lo oculte con [hidden]; la visibilidad la mide isVisible().
  note(`Lector: «Nueva carpeta» en el DOM = ${await newFolder.count()}, visible = ${(await newFolder.count()) ? await newFolder.first().isVisible() : false}`);
  await mark(rpage.locator('label.upload-label'), '«Subir archivo» visible sin documents:manage');
  const leaseRow = rpage.locator('tr', { hasText: 'QA-33 notas de la reunión.txt' }).first();
  await mark(leaseRow.locator('select'), 'Tipo editable');
  const rowButtons = leaseRow.locator('td.row-actions button');
  await mark(rowButtons.nth(1), 'Renombrar y borrar visibles');
  await mark(rowButtons.nth(2), '');
  await rpage.screenshot({ path: `${SHOTS}/06-lector-ve-acciones-de-gestion.png` });
  await clearMarks(rpage);

  await rpage.locator('input[type="file"]').setInputFiles({ name: 'QA-33 intento del lector.txt', mimeType: 'text/plain', buffer: Buffer.from('QA-33\n') });
  note(`Lector sube: ${await toastText(rpage)}`);
  await rpage.screenshot({ path: `${SHOTS}/07-lector-sube-y-recibe-403.png` });
  await dismissToasts(rpage);

  await leaseRow.locator('select').selectOption('CONTRACT');
  note(`Lector cambia Tipo: ${await toastText(rpage)}`);
  await rpage.screenshot({ path: `${SHOTS}/08-lector-cambia-tipo-y-recibe-403.png` });
  await rd.context.close();

  // ── La misma factura impresa antes y después de cambiar la dirección de la empresa ───────────
  const doc = await browser.newContext({ viewport: { width: 820, height: 1100 }, deviceScaleFactor: 2 });
  for (const [file, label] of [['factura-antes.html', 'Calle QA 3'], ['factura-despues.html', 'Av. QA-33 Nueva Dirección 99']]) {
    const p = await doc.newPage();
    await p.goto(`file://${DIR}/${file}`);
    await p.waitForTimeout(600);
    const line = p.getByText(label, { exact: true }).first();
    await mark(line, file.includes('antes') ? 'Dirección al emitir' : 'Dirección actual, no la del día de emisión');
    await p.screenshot({ path: `${SHOTS}/${file.replace('.html', '.png')}`, fullPage: true });
    await p.close();
  }
  await doc.close();

  // Las dos impresiones de B0200000001, recortadas a la cabecera, una junto a la otra.
  const flow = fs.readFileSync(`${DIR}/flow.txt`, 'utf8');
  const side = (file, title) => `
    <figure>
      <figcaption>${title}</figcaption>
      <div class="crop"><img src="file://${SHOTS}/${file}" alt=""></div>
    </figure>`;
  const compare = await browser.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2 });
  const cp = await compare.newPage();
  fs.writeFileSync(`${DIR}/factura-comparacion.html`, `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
    body { margin: 0; padding: 24px; font: 14px/1.45 system-ui, sans-serif; background: #f4f5f8; color: #101828; }
    h1 { font-size: 18px; margin: 0 0 4px; } p.lead { margin: 0 0 16px; color: #475467; }
    .row { display: flex; gap: 20px; } figure { margin: 0; flex: 1; background: #fff; border: 1px solid #d0d5dd; border-radius: 8px; padding: 12px; }
    figcaption { font-weight: 600; margin-bottom: 8px; } .crop { height: 470px; overflow: hidden; border: 1px solid #eaecf0; }
    .crop img { width: 100%; display: block; } pre { background: #101828; color: #e4e7ec; padding: 12px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; margin-top: 16px; }
  </style></head><body>
    <h1>La misma factura emitida (B0200000001), impresa dos veces por GET /api/v1/invoices/:id/print</h1>
    <p class="lead">Entre una impresión y otra solo cambió la dirección en el perfil de la empresa. El comprobante ya estaba emitido; la reimpresión toma la dirección de hoy.</p>
    <div class="row">${side('factura-antes.png', 'Impresa al emitir')}${side('factura-despues.png', 'Reimpresa después de cambiar la dirección de la empresa')}</div>
    <pre>${flow.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</pre>
  </body></html>`);
  await cp.goto(`file://${DIR}/factura-comparacion.html`);
  await cp.waitForTimeout(500);
  await cp.screenshot({ path: `${SHOTS}/09-factura-reimpresa-antes-y-despues.png`, fullPage: true });
  await compare.close();
  await browser.close();
  fs.writeFileSync(`${DIR}/shots-flow.txt`, log.join('\n') + '\n');
})().catch((error) => {
  try { process.kill(CLAMD_PID, 'SIGCONT'); } catch {}
  console.error(error);
  process.exit(1);
});
