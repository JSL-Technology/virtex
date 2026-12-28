const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const { go, mark, RED } = require('./marcas');
const conta = require('./comun').empresas.Conta33P.owner;
const API = 'http://localhost:3000/api/v1';
const lista = (j) => (Array.isArray(j) ? j : (j?.items ?? j?.data ?? []));
(async () => {
  const b = await chromium.launch();
  const c = await openAs(b, conta, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const f = lista(
    await (await c.context.request.get(`${API}/invoices?limit=50`)).json(),
  ).find((x) => /^B/.test(x.fiscalNumber ?? ''));
  console.log(f.invoiceNumber, f.fiscalNumber);
  await go(c, `/invoices/${f.id}`);
  await c.page.waitForTimeout(900);
  await mark(
    c.page
      .locator('.meta-item')
      .filter({ hasText: f.fiscalNumber })
      .filter({ visible: true })
      .first(),
    'Rotula «e-NCF» un número B02, que es un NCF tradicional: los electrónicos empiezan por E',
    RED,
    'abajo',
  );
  await c.page.screenshot({
    path: path.join(
      require('./comun').SHOTS,
      'v14b-ncf-rotulado-como-e-ncf.png',
    ),
  });
  const r = await c.context.request.get(`${API}/invoices/${f.id}/pdf`);
  console.log('pdf', r.status(), r.headers()['content-type']);
  if (r.ok())
    require('fs').writeFileSync(
      path.join(require('./comun').RECORRIDOS, 'factura.pdf'),
      await r.body(),
    );
  await c.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
