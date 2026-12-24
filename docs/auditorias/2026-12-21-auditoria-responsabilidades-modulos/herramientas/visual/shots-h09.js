// H-09 / V-35: lo que se ve no es lo que se guarda. node shots-h09.js antes|despues cobro|factura|asiento
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const { go, button, mark, clear, RED, GREEN } = require('./marcas');
const V = require('./comun').DIR;
const SHOTS = path.join(V, 'shots');
const API = 'http://localhost:3000/api/v1';
const lista = (j) => (Array.isArray(j) ? j : (j?.items ?? j?.data ?? []));
const [, , fase, que] = process.argv;
const antes = fase === 'antes';
const color = antes ? RED : GREEN;
const conta = require('./comun').empresas;
const company = require('./comun').company;
const DOCS = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
// Una nota en un hueco libre de la página, sin tapar lo que se señala.
const nota = (p, texto, c, x, y, ancho = 330) =>
  p.evaluate(
    ([t, col, l, top, w]) => {
      const n = document.createElement('span');
      n.textContent = t;
      n.setAttribute('data-qa33-tag', '');
      Object.assign(n.style, {
        position: 'fixed',
        zIndex: 2147483000,
        left: `${l}px`,
        top: `${top}px`,
        maxWidth: `${w}px`,
        background: col,
        color: '#fff',
        font: '600 13px/1.4 system-ui, sans-serif',
        padding: '6px 10px',
        borderRadius: '4px',
        pointerEvents: 'none',
      });
      document.body.appendChild(n);
    },
    [texto, c, x, y, ancho],
  );
const foto = (p, n) => p.screenshot({ path: path.join(SHOTS, `${n}.png`) });
const lee = (p, c) =>
  p
    .locator(`input[formcontrolname="${c}"]`)
    .filter({ visible: true })
    .evaluateAll((l) => l.map((i) => i.value));
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, que === 'cobro' ? conta.Conta33P.owner : DOCS, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  const res = { fase, que };
  if (que === 'cobro') {
    await go(s, '/customer-receipts/new');
    const cc = p
      .locator('#customerId, vx-select[formcontrolname="customerId"] input')
      .filter({ visible: true })
      .first();
    await cc.click();
    await cc.fill('Consumidor');
    const o = p.locator('[role="option"]').filter({ visible: true }).first();
    await o.waitFor({ timeout: 9000 });
    await o.click();
    await p.waitForTimeout(1200);
    const m = p
      .locator('input[formcontrolname="amountReceived"]')
      .filter({ visible: true })
      .first();
    await m.click();
    await m.press('Control+A');
    await m.pressSequentially('300', { delay: 110 });
    await p.waitForTimeout(600);
    res.muestra = await lee(p, 'amount');
    const fila = p
      .locator('tr')
      .filter({ has: p.locator('input[formcontrolname="amount"]') })
      .filter({ visible: true });
    res.salda = (
      await fila
        .locator('td')
        .filter({ hasText: /^\s*[\d,.]+\s*$/ })
        .allInnerTexts()
    ).map((t) => t.trim());
    await p
      .locator('input[formcontrolname="amount"]')
      .filter({ visible: true })
      .first()
      .scrollIntoViewIfNeeded();
    await p.waitForTimeout(200);
    await mark(
      p
        .locator('input[formcontrolname="amount"]')
        .filter({ visible: true })
        .first(),
      '',
      color,
    );
    await mark(
      fila
        .first()
        .locator('td')
        .filter({ hasText: /^\s*[\d,.]+\s*$/ })
        .last(),
      '',
      color,
    );
    await nota(
      p,
      antes
        ? 'Recibo 300. La primera fila dice «3» en Efectivo y «118.00» en Salda: se quedó con el primer dígito que tecleé.'
        : 'Recibo 300. Cada fila enseña lo que se aplica: 118 + 118 + 64.',
      color,
      690,
      440,
      480,
    );
    await foto(
      p,
      antes ? 'v35a-cobro-que-muestra-3-y-aplica-118' : 'v35d-cobro-corregido',
    );
    await clear(p);
    await p
      .locator('input[formcontrolname="amount"]')
      .filter({ visible: true })
      .first()
      .fill('100');
    let cuerpo = null;
    await p.route('**/customer-payments', (r) => {
      if (r.request().method() === 'POST') {
        cuerpo = r.request().postDataJSON();
        return r.abort();
      }
      return r.continue();
    });
    await button(p, 'Guardar').last().click();
    await p.waitForTimeout(900);
    const aviso = p
      .locator('[role="alertdialog"], [role="dialog"]')
      .filter({ visible: true });
    if (await aviso.count()) {
      res.aviso = (await aviso.first().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 200);
      await button(p, 'Guardar como anticipo').click();
      await p.waitForTimeout(700);
    }
    res.escrito = '100 en la primera fila';
    res.enviado = cuerpo && {
      recibido: cuerpo.amountReceived,
      aplicado: cuerpo.lines.map((l) => l.amount),
    };
  }
  if (que === 'factura') {
    let n = 0;
    const com = await openAs(b, 'qa-compras33-visual@example.test', {
      password: 'QaMiembro!2026',
    });
    const call = async (x, m, u, data) => {
      const t =
        (await x.context.cookies()).find((c) => /XSRF-TOKEN$/.test(c.name))
          ?.value ?? '';
      const r = await x.context.request.fetch(API + u, {
        method: m,
        data,
        headers: {
          'x-xsrf-token': t,
          origin: 'http://localhost:4200',
          'idempotency-key': `qa-33-h09-${Date.now()}-${n++}`,
        },
      });
      const j = await r.json().catch(() => null);
      if (r.status() >= 300)
        throw new Error(
          `${m} ${u} → ${r.status()} ${JSON.stringify(j).slice(0, 200)}`,
        );
      return j;
    };
    const F = path.join(V, 'recorridos/orden-h09.json');
    let o = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, 'utf8')) : null;
    if (!o) {
      const prod = lista(await call(s, 'GET', '/inventory')).find((x) =>
        /Café/.test(x.name),
      );
      const prov = lista(await call(com, 'GET', '/suppliers'))[0];
      o = await call(com, 'POST', '/procurement/orders', {
        supplierId: prov.id,
        currencyCode: 'DOP',
        lines: [
          {
            productId: prod.id,
            description: prod.name,
            quantity: 4,
            unitPrice: 200,
          },
        ],
      });
      await call(com, 'POST', `/procurement/orders/${o.id}/submit`);
      await call(s, 'POST', `/procurement/orders/${o.id}/approve`);
      await call(com, 'POST', `/procurement/orders/${o.id}/send`);
      fs.writeFileSync(F, JSON.stringify({ id: o.id, number: o.number }));
    }
    await com.save();
    await go(s, `/accounts-payable/new?purchaseOrderId=${o.id}`);
    await p.waitForTimeout(1000);
    res.orden = '4 × 200';
    res.muestra = [await lee(p, 'quantity'), await lee(p, 'unitPrice')];
    const q = p
      .locator('input[formcontrolname="quantity"]')
      .filter({ visible: true })
      .first();
    const u = p
      .locator('input[formcontrolname="unitPrice"]')
      .filter({ visible: true })
      .first();
    await q.scrollIntoViewIfNeeded();
    const linea = p
      .locator('.line-grid')
      .filter({ has: p.locator('input[formcontrolname="quantity"]') })
      .filter({ visible: true })
      .first();
    await q.fill('3');
    await u.fill('150');
    await u.press('Tab');
    await p.waitForTimeout(500);
    res.trasEscribir = [await lee(p, 'quantity'), await lee(p, 'unitPrice')];
    res.totalLinea = (await linea.locator('.line-total').innerText()).trim();
    await mark(linea, '', color);
    await nota(
      p,
      antes
        ? 'La orden dice «Café molido», 4 × 200. La fila salió vacía, con 1 × 0. Escribo 3 × 150 y el total sigue en 800.00.'
        : 'La fila trae «Café molido», 4 × 200. Escribo 3 × 150 y el total es 450.00.',
      color,
      850,
      795,
      480,
    );
    await foto(
      p,
      antes ? 'v35b-factura-que-ignora-lo-escrito' : 'v35e-factura-corregida',
    );
    await clear(p);
    let cuerpo = null;
    await p.route('**/accounts-payable', (r) => {
      if (r.request().method() === 'POST') {
        cuerpo = r.request().postDataJSON();
        return r.abort();
      }
      return r.continue();
    });
    await button(p, 'Guardar factura').last().click();
    await p.waitForTimeout(1200);
    res.enviado =
      cuerpo &&
      (cuerpo.lines ?? []).map((l) => `${l.quantity} × ${l.unitPrice}`);
  }
  if (que === 'asiento') {
    await go(s, '/accounting/journal-entries/new');
    const c = p
      .locator('input[formcontrolname="debit"]')
      .filter({ visible: true });
    const mas = button(p, 'Agregar línea').last();
    while ((await c.count()) < 3) {
      await mas.click();
      await p.waitForTimeout(150);
    }
    for (let i = 0; i < 3; i++) await c.nth(i).fill(['100', '200', '300'][i]);
    await c.nth(2).press('Tab');
    res.antes = await lee(p, 'debit');
    const filas = p
      .locator('tr, .entry-line, .line-row')
      .filter({ has: p.locator('input[formcontrolname="debit"]') })
      .filter({ visible: true });
    await filas.nth(1).scrollIntoViewIfNeeded();
    if (antes) {
      await mark(
        filas.nth(1).locator('button').last(),
        'Quito esta línea: la de 200',
        RED,
        'izquierda',
      );
      await foto(p, 'v35c1-asiento-quito-la-de-200');
      await clear(p);
    }
    await filas.nth(1).locator('button').last().click();
    await p.waitForTimeout(500);
    res.quedan = await lee(p, 'debit');
    await mark(filas.nth(1), '', color);
    await nota(
      p,
      antes
        ? 'Quité la de 200 y sigue a la vista: ha desaparecido la de 300. El total, 400.00, delata que el documento tiene 100 y 300.'
        : 'Quité la de 200 y queda la de 300. Total: 400.00.',
      color,
      850,
      760,
      480,
    );
    await foto(
      p,
      antes ? 'v35c2-asiento-desaparece-la-de-300' : 'v35f-asiento-corregido',
    );
    res.totales = (
      await p
        .locator('tfoot, .totals, .entry-totals')
        .filter({ visible: true })
        .allInnerTexts()
    )
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .slice(0, 2);
  }
  console.log(JSON.stringify(res));
  fs.mkdirSync(path.join(V, 'recorridos'), { recursive: true });
  fs.writeFileSync(
    path.join(V, `recorridos/h09-${fase}-${que}.json`),
    JSON.stringify(res, null, 1),
  );
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 400));
  process.exit(1);
});
