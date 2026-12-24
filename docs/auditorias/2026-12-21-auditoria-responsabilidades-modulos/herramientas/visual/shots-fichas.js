const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { openAs } = require('./sesion');
const { go, mark, clear, RED } = require('./marcas');
const V = require('./comun').DIR;
const conta = require('./comun').empresas.Conta33P.owner;
const docs = require('./comun').company.people.find((p) =>
  p.email.startsWith('qa-docs33'),
).email;
const API = 'http://localhost:3000/api/v1';
const st = JSON.parse(
  fs.readFileSync(path.join(V, 'recorridos/compras-estado.json'), 'utf8'),
);
const lista = (j) => (Array.isArray(j) ? j : (j?.items ?? j?.data ?? []));
(async () => {
  const b = await chromium.launch();
  const op = {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  };
  const s = await openAs(b, docs, op);
  await go(s, `/accounts-payable/${st.bill}`);
  await s.page.waitForTimeout(700);
  const h = s.page
    .locator('h2, h3')
    .filter({ hasText: 'Información general' })
    .filter({ visible: true })
    .first();
  console.log(
    'ficha de proveedor: padding del contenedor',
    await h.evaluate((e) => {
      const c = e.closest('.card') ?? e.parentElement.parentElement;
      const x = getComputedStyle(c);
      const y = getComputedStyle(
        e.nextElementSibling ?? e.parentElement.nextElementSibling ?? e,
      );
      return JSON.stringify({
        clase: c.className,
        padding: x.padding,
        titulo: getComputedStyle(e).fontSize,
        siguiente: y.padding,
      });
    }),
  );
  await mark(
    h,
    'Sin margen interior: el título y los datos tocan el borde de la tarjeta',
    RED,
    'derecha',
  );
  await s.page.screenshot({
    path: path.join(V, 'shots/v16c-ficha-sin-margenes.png'),
  });
  await clear(s.page);
  await s.save();
  const c = await openAs(b, conta, op);
  const f = lista(
    await (await c.context.request.get(`${API}/invoices?limit=50`)).json(),
  ).find((x) => x.status !== 'Draft');
  await go(c, `/invoices/${f.id}`);
  await c.page.waitForTimeout(900);
  await c.page.screenshot({ path: path.join(V, 'recorridos/ficha-venta.png') });
  await c.page.mouse.move(900, 600);
  await c.page.mouse.wheel(0, 900);
  await c.page.waitForTimeout(400);
  await c.page.screenshot({
    path: path.join(V, 'recorridos/ficha-venta-2.png'),
  });
  await c.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
