// Igual que quitar_linea.js, para las filas que se atan a datos y no a un FormArray: el campo se reconoce por su posición en la fila.
// Uso: QA_PASSWORD=… node quitar_linea_datos.js <correo> <salida.json>
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const { go, button } = require('./marcas');
const FORMAS = [
  ['Asiento recurrente', '/accounting/recurring-entries/new', null],
  ['Plantilla de asiento', '/accounting/entry-templates/new', null],
  ['Solicitud de cotización', '/purchasing/rfqs', null],
  ['Acuerdo de compra', '/purchasing/agreements', null],
];
(async () => {
  const [, , correo, salida] = process.argv;
  const b = await chromium.launch();
  const s = await openAs(b, correo, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
  });
  const p = s.page;
  const res = [];
  for (const [nombre, ruta] of FORMAS) {
    const r = { nombre, ruta };
    try {
      await go(s, ruta);
      const quitar = p
        .locator('button[aria-label*="uitar"], button[aria-label*="liminar"]')
        .filter({ visible: true });
      const quitarTexto = p
        .locator('button')
        .filter({ hasText: /^\s*(Quitar|Eliminar)( línea)?\s*$/ })
        .filter({ visible: true });
      const q = (await quitar.count()) ? quitar : quitarTexto;
      const anadir = p
        .locator('button')
        .filter({ hasText: /Agregar|Añadir/ })
        .filter({ hasText: /l[ií]nea|artículo|producto/i })
        .filter({ visible: true })
        .last();
      for (let i = 0; i < 4 && (await q.count()) < 3; i++) {
        await anadir.click({ timeout: 4000 });
        await p.waitForTimeout(200);
      }
      const campo = (i) =>
        q
          .nth(i)
          .locator(
            'xpath=ancestor::*[self::tr or contains(concat(" ",@class," ")," form-grid ")][1]',
          )
          .locator('input:not([role="combobox"]):not([type="checkbox"])')
          .first();
      const n = Math.min(await q.count(), 3);
      r.filas = n;
      const num = (await campo(0).getAttribute('type')) === 'number';
      for (let i = 0; i < n; i++)
        await campo(i).fill(num ? String(11 * (i + 1)) : `QA-${'ABC'[i]}`);
      const lee = async () => {
        const v = [];
        for (let i = 0; i < Math.min(await q.count(), 3); i++)
          v.push(await campo(i).inputValue());
        return v;
      };
      r.antes = await lee();
      await q.nth(1).click({ timeout: 4000 });
      await p.waitForTimeout(400);
      r.despues = await lee();
      r.bien =
        JSON.stringify(r.despues) ===
        JSON.stringify(r.antes.filter((_, i) => i !== 1));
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
