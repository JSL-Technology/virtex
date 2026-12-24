// En cada formulario con líneas: llena tres, quita la segunda y mira cuáles quedan en la pantalla. No guarda nada.
// Uso: QA_PASSWORD=… node quitar_linea.js <correo> <salida.json> [nombre…]
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const { go } = require('./marcas');
const FORMAS = [
  ['Cotización', '/quotes/new', 'description', 't'],
  ['Factura de venta', '/invoices/new', 'description', 't'],
  ['Factura de proveedor', '/accounts-payable/new', 'product', 't'],
  ['Orden de compra', '/purchasing/orders/new', 'description', 't'],
  ['Requisición', '/purchasing/requisitions/new', 'description', 't'],
  ['Asiento contable', '/accounting/journal-entries/new', 'debit', 'n'],
  ['Ajuste de auditoría', '/accounting/audit-adjustments/new', 'debit', 'n'],
  ['Presupuesto', '/accounting/budgets/new', 'amount', 'n'],
  ['Transferencia de inventario', '/inventory/transfers/new', 'quantity', 'n'],
  ['Ajuste de inventario', '/inventory/adjustments/new', 'quantityChange', 'n'],
  ['Lista de precios', '/masters/price-lists/new', 'price', 'n'],
];
(async () => {
  const [, , correo, salida, ...solo] = process.argv;
  const b = await chromium.launch();
  const s = await openAs(b, correo, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const p = s.page;
  const res = [];
  for (const [nombre, ruta, campo, tipo] of FORMAS.filter(
    (f) => !solo.length || solo.includes(f[0]),
  )) {
    const r = { nombre, ruta, campo };
    try {
      await go(s, ruta);
      const c = p
        .locator(`input[formcontrolname="${campo}"]`)
        .filter({ visible: true });
      const anadir = p
        .locator('button')
        .filter({ hasText: /l[ií]nea|precio|producto|cuenta/i })
        .filter({ hasText: /Agregar|Añadir|Nueva/i })
        .filter({ visible: true })
        .last();
      for (let i = await c.count(); i < 3; i++) {
        await anadir.click({ timeout: 4000 });
        await p.waitForTimeout(120);
      }
      const valores =
        tipo === 't'
          ? ['QA-A', 'QA-B', 'QA-C', 'QA-D']
          : ['11', '22', '33', '44'];
      const n = await c.count();
      for (let i = 0; i < n; i++)
        await c.nth(i).fill(valores[i], { timeout: 4000 });
      r.antes = await c.evaluateAll((l) => l.map((i) => i.value));
      const fila = c
        .nth(1)
        .locator(
          'xpath=ancestor::*[self::tr or contains(concat(" ",@class," ")," line-grid ") or contains(@class,"line-row") or contains(@class,"entry-line")][1]',
        );
      await fila
        .locator('button')
        .filter({ visible: true })
        .last()
        .click({ timeout: 4000 });
      await p.waitForTimeout(350);
      r.despues = await c.evaluateAll((l) => l.map((i) => i.value));
      r.esperado = r.antes.filter((_, i) => i !== 1);
      r.bien = JSON.stringify(r.despues) === JSON.stringify(r.esperado);
    } catch (e) {
      r.error = String(e.message).split('\n')[0].slice(0, 160);
    }
    res.push(r);
    console.log(
      `${r.error ? '?' : r.bien ? 'BIEN' : 'MAL '} ${nombre}: ${r.error ?? `${r.antes} → quito la 2.ª → quedan ${r.despues}`}`,
    );
  }
  fs.writeFileSync(salida, JSON.stringify(res, null, 1));
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).split('\n')[0]);
  process.exit(1);
});
