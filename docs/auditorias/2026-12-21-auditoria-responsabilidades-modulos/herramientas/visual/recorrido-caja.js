/** Recorrido de la caja, solo con sus botones: abrir turno, vender en efectivo, imprimir y cerrar con arqueo. QA-CONTA33. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const conta = require('./comun').empresas.Conta33.owner;
const API = 'http://localhost:3000/api/v1';
const OUT = require('./comun').RECORRIDOS;
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, conta, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  p.setDefaultTimeout(8000);
  const api = [];
  const pasos = [];
  p.on('response', (r) => {
    if (r.url().startsWith(API) && r.request().method() !== 'GET')
      api.push(
        `${r.status()} ${r.request().method()} ${r
          .url()
          .replace(API, '')
          .replace(/[0-9a-f-]{36}/g, ':id')}`,
      );
  });
  const t = (id) =>
    p.locator(`[data-testid="${id}"]`).filter({ visible: true }).first();
  const paso = async (nombre, fn) => {
    api.length = 0;
    let nota = '';
    try {
      nota = (await fn()) ?? '';
    } catch (e) {
      nota = `FALLÓ: ${String(e.message).split('\n')[0].slice(0, 200)}`;
    }
    await p.waitForTimeout(700);
    const dlg = p.locator('[role="dialog"]').filter({ visible: true });
    const dialogo = (await dlg.count())
      ? (await dlg.first().innerText()).replace(/\s+/g, ' ').slice(0, 420)
      : '';
    pasos.push({ n: pasos.length + 1, nombre, api: [...api], nota, dialogo });
    console.log(
      `${pasos.length}. ${nombre} | API ${JSON.stringify(api)} | ${nota} | diálogo: ${dialogo}`,
    );
    await p.screenshot({ path: path.join(OUT, `pos${pasos.length}.png`) });
  };
  await p.goto('http://localhost:4200/pos/index.html');
  await p.waitForTimeout(3500);
  await paso('La caja, con la sesión del ERP', async () =>
    (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200),
  );
  await paso('Abrir turno con 500 de fondo', async () => {
    await t('pos-opening-float').fill('500');
    await t('pos-open-shift').locator('button[type="submit"]').click();
    await p.waitForTimeout(1500);
  });
  await paso('Tocar el producto dos veces', async () => {
    const x = p
      .locator('[data-testid="pos-catalog"] button')
      .filter({ hasText: 'QA- Café' })
      .first();
    await x.click();
    await x.click();
    return (await t('pos-total').innerText()).trim();
  });
  await paso('Cobrar', async () => {
    await t('pos-charge').click();
  });
  await paso('Efectivo 500 y confirmar', async () => {
    await t('pos-pay-cash-input').fill('500');
    await p.waitForTimeout(300);
    const c = await t('pos-pay-change')
      .innerText()
      .catch(() => '');
    await t('pos-pay-confirm').click();
    await p.waitForTimeout(2500);
    return `vuelto ${c}`;
  });
  await paso('Nueva venta', async () => {
    const f = await t('pos-sale-fiscal-document')
      .innerText()
      .catch(() => 'sin comprobante a la vista');
    await t('pos-new-sale').click();
    return f;
  });
  await paso('Cerrar turno', async () => {
    await t('pos-close-shift').click();
    await p.waitForTimeout(1200);
  });
  await paso('Contar 736 y confirmar', async () => {
    const c = t('pos-counted-cash');
    await c.fill('736');
    await p.waitForTimeout(400);
    await t('pos-confirm-close').click();
    await p.waitForTimeout(2000);
  });
  fs.writeFileSync(path.join(OUT, 'caja.json'), JSON.stringify(pasos, null, 1));
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
