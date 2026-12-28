/** Recorrido de la venta a crédito, solo con los botones de cada pantalla. Empresa QA-CONTA33P (datos QA-). QA_PASSWORD=… node recorrido-ventas.js <parte> */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const { go, button, action } = require('./marcas');
const V = require('./comun').DIR;
const OUT = path.join(V, 'recorridos');
const API = 'http://localhost:3000/api/v1';
const conta =
  require('./comun').empresas[process.env.QA_EMPRESA || 'Conta33P'].owner;
const corto = (u) =>
  u.replace(/.*\/e\/[^/]+/, '').replace(/[0-9a-f-]{36}/g, ':id');
const idDe = (u) => (u.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []).pop();
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, conta, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  p.setDefaultTimeout(9000);
  const api = [];
  p.on('response', (r) => {
    if (
      r.url().startsWith(API) &&
      r.request().method() !== 'GET' &&
      !/me\/workspace|preview/.test(r.url())
    )
      api.push(
        `${r.status()} ${r.request().method()} ${corto(r.url().replace(API, ''))}`,
      );
  });
  const parte = process.argv[2];
  const F = path.join(OUT, 'ventas-estado.json');
  const st = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, 'utf8')) : {};
  const pasos = [];
  const dlg = () =>
    p
      .locator('[role="dialog"], [role="alertdialog"]')
      .filter({ visible: true })
      .first();
  const texto = async () =>
    (await p.locator('.dv-content-container').last().innerText()).replace(
      /\s+/g,
      ' ',
    );
  const paso = async (nombre, fn) => {
    api.length = 0;
    let nota = '';
    try {
      nota = (await fn()) ?? '';
    } catch (e) {
      nota = `FALLÓ: ${String(e.message).split('\n')[0].slice(0, 200)}`;
    }
    await p.waitForTimeout(800);
    const avisos = (await p.locator('app-toast').allInnerTexts()).map((t) =>
      t.replace(/\s+/g, ' ').trim(),
    );
    const bot = [
      ...new Set(
        (
          await p
            .locator('.dv-content-container button, .dv-content-container a')
            .filter({ visible: true })
            .allInnerTexts()
        )
          .map((t) => t.replace(/\s+/g, ' ').trim())
          .filter((t) => t && t.length < 40),
      ),
    ];
    pasos.push({
      n: pasos.length + 1,
      nombre,
      url: corto(p.url()),
      api: [...api],
      avisos,
      nota,
    });
    console.log(
      `${pasos.length}. ${nombre} → ${corto(p.url())} | API ${JSON.stringify(api)} | avisos ${JSON.stringify(avisos)} | ${nota} | botones ${JSON.stringify(bot.slice(0, 16))}`,
    );
    await p.screenshot({
      path: path.join(OUT, `v${parte}-${pasos.length}.png`),
    });
  };
  const confirma = async () => {
    await p.waitForTimeout(600);
    if (!(await dlg().count())) return '';
    const t = (await dlg().innerText()).replace(/\s+/g, ' ').slice(0, 260);
    await dlg().locator('button').filter({ visible: true }).last().click();
    await p.waitForTimeout(1500);
    return `pregunta: ${t}`;
  };
  if (parte === '1') {
    await paso('Nueva cotización: cliente, línea y guardar', async () => {
      await go(s, '/quotes/new');
      const c = p
        .locator('vx-select[formcontrolname="customerId"] input, #customerId')
        .filter({ visible: true })
        .first();
      await c.click();
      await c.fill('Consumidor');
      const o = p.locator('[role="option"]').filter({ visible: true }).first();
      await o.waitFor();
      await o.click();
      await p
        .locator('input[formcontrolname="description"]')
        .filter({ visible: true })
        .first()
        .fill('QA- Servicio de instalación');
      await p
        .locator('input[formcontrolname="unitPrice"]')
        .filter({ visible: true })
        .first()
        .fill('1000');
      await button(p, 'Guardar').last().click();
      await p.waitForTimeout(1500);
      st.quote = idDe(p.url());
    });
    await paso('Marcar como enviada', async () => {
      await button(p, 'Marcar como enviada').first().click();
      return confirma();
    });
    await paso('Aceptada por el cliente', async () => {
      await button(p, 'Aceptada por el cliente').first().click();
      return confirma();
    });
    await paso('Convertir en factura', async () => {
      await button(p, 'Convertir en factura').first().click();
      const r = await confirma();
      await p.waitForTimeout(1200);
      st.invoice = idDe(p.url());
      return r;
    });
  }
  if (parte === '2') {
    await paso('La factura en borrador', async () => {
      await go(s, `/invoices/${st.invoice}`);
      return (await texto()).slice(0, 260);
    });
    await paso('Emitir', async () => {
      await p
        .locator('button')
        .filter({ hasText: /Emitir/ })
        .filter({ visible: true })
        .last()
        .click();
      return confirma();
    });
    await paso('Registrar cobro', async () => {
      await action(p, 'Registrar cobro').first().click();
      await p.waitForTimeout(1600);
      return (await texto()).slice(0, 330);
    });
    await paso('Guardar el cobro', async () => {
      await button(p, 'Guardar').last().click();
      const r = await confirma();
      return `${r} | ${(await texto()).slice(0, 260)}`;
    });
  }
  fs.writeFileSync(F, JSON.stringify(st));
  fs.writeFileSync(
    path.join(OUT, `ventas-${parte}.json`),
    JSON.stringify(pasos, null, 1),
  );
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
