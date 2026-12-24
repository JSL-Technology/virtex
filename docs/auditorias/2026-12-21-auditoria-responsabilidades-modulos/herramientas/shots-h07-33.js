/**
 * Auditoría #33 — H-07 en vivo: el propietario de QA-DOCS33 intenta eliminar a «QA Vendedora33»
 * (un miembro con UNA notificación) desde Configuración → Usuarios. Navegador real contra el
 * cliente en :4200 y la API en :3000. Marca en rojo lo que falla.
 */
const { chromium } = require('playwright');
const fs = require('fs');

const DIR = process.env.AUDITORIA_DIR || require('path').join(require('os').tmpdir(), 'auditoria-33');
const SHOTS = `${DIR}/shots`;
fs.mkdirSync(SHOTS, { recursive: true });
const company = JSON.parse(fs.readFileSync(`${DIR}/company.json`, 'utf8'));
const owner = company.people.find((p) => p.email.startsWith('qa-docs33'));
const PASSWORD = 'QaVerificador!2026';
const log = [];
const note = (line) => {
  log.push(line);
  console.log(line);
};

async function mark(locator, label, color = '#d92d20') {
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

async function clearMarks(page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-qa33-tag]').forEach((tag) => tag.remove());
    document.querySelectorAll('*').forEach((el) => {
      if (el.style && el.style.outline) el.style.outline = '';
    });
  });
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2, locale: 'es-DO' });
  const page = await context.newPage();
  await page.goto('http://localhost:4200/es/auth/login');
  await page.locator('input[autocomplete="username"]').fill(owner.email);
  await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/e\//, { timeout: 90000 });
  const base = page.url().replace(/(\/e\/[^/#?]+).*/, '$1');
  note(`Sesión del propietario: ${base}`);

  await page.goto(`${base}#settings/users`);
  const row = page.locator('tr', { hasText: 'QA Vendedora33' }).first();
  await row.waitFor({ timeout: 60000 });
  await page.waitForTimeout(600);
  note(`Filas de usuarios: ${await page.locator('tbody tr').count()}; «QA Vendedora33» visible: ${await row.isVisible()}`);

  // 1. El menú de la fila → «Eliminar cuenta» → «Eliminar permanentemente» → step-up.
  await row.locator('.btn-icon').first().click();
  const menuDelete = page.locator('.menu-item-danger').first();
  await menuDelete.waitFor({ timeout: 10000 });
  await menuDelete.click();
  const confirm = page.locator('.modal .btn-danger').first();
  await confirm.waitFor({ state: 'visible', timeout: 10000 });
  await mark(page.locator('.modal-content', { hasText: 'QA Vendedora33' }).first(), '1. El propietario confirma la eliminación de QA Vendedora33');
  await page.screenshot({ path: `${SHOTS}/30a-eliminar-miembro-confirmacion.png` });
  await clearMarks(page);
  await confirm.click();
  const credential = page.locator('#step-up-credential');
  await credential.waitFor({ timeout: 15000 });
  await credential.fill(PASSWORD);
  const responsePromise = page.waitForResponse((response) => response.request().method() === 'DELETE' && /\/api\/v1\/users\//.test(response.url()), { timeout: 30000 });
  await page.locator('.primary-button', { hasText: /confirm|Confirmar|Continuar|Verificar/i }).last().click().catch(async () => {
    await credential.press('Enter');
  });
  const response = await responsePromise;
  note(`DELETE ${new URL(response.url()).pathname} → HTTP ${response.status()} ${(await response.text()).slice(0, 200)}`);

  // 2. El aviso que recibe el propietario.
  const toast = page.locator('[role="alert"], .toast, .notification-toast, vx-toast').filter({ hasText: /eliminar|depend/i }).first();
  await toast.waitFor({ timeout: 15000 });
  const toastText = (await toast.innerText()).replace(/\s+/g, ' ').trim();
  note(`Aviso: ${toastText}`);
  await mark(toast, '2. 409: «otros registros dependen» — una sola notificación');
  await page.screenshot({ path: `${SHOTS}/30b-eliminar-miembro-rechazado.png` });
  await clearMarks(page);

  // 3. La persona sigue en la empresa, con su rol.
  await page.waitForTimeout(4000);
  await page.reload();
  const again = page.locator('tr', { hasText: 'QA Vendedora33' }).first();
  await again.waitFor({ timeout: 60000 });
  await page.waitForTimeout(600);
  await mark(again, '3. Sigue siendo miembro, con su rol: no hay forma de sacarla de la empresa');
  await page.screenshot({ path: `${SHOTS}/30c-miembro-sigue-en-la-empresa.png` });
  note(`Tras recargar, «QA Vendedora33» sigue en la lista: ${await again.isVisible()}`);

  fs.writeFileSync(`${DIR}/shots-h07-flow.txt`, log.join('\n') + '\n');
  await browser.close();
})().catch((error) => {
  console.error(error);
  fs.writeFileSync(`${DIR}/shots-h07-flow.txt`, log.join('\n') + `\nERROR: ${error.message}\n`);
  process.exit(1);
});
