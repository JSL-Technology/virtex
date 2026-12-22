const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const { go, mark, clear, RED } = require('./marcas');
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, process.argv[2], {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  await go(s, '/masters/price-lists/new');
  await p.waitForTimeout(300);
  const menu = p
    .locator('a')
    .filter({ hasText: /^\s*Listas de precios\s*$/ })
    .filter({ visible: true })
    .first();
  await mark(
    menu,
    'El menú y la dirección (/masters/price-lists/new) dicen «Listas de precios»',
    RED,
    'abajo',
  );
  await mark(
    p.locator('h1').filter({ visible: true }).first(),
    'La pantalla enseña «Inicio»',
    RED,
    'derecha',
  );
  await p.screenshot({
    path: path.join(require('./comun').SHOTS, 'v36a-limite-de-pestanas.png'),
  });
  await clear(p);
  console.log(
    'dirección',
    p.url().replace(/.*\/e\/[^/]+/, ''),
    '· aviso',
    (await p.locator('app-toast').allInnerTexts())
      .join(' ')
      .replace(/\s+/g, ' '),
  );
  await p.locator('.dv-tab').first().click({ button: 'right' });
  await p.waitForTimeout(300);
  await p
    .locator('button, [role="menuitem"]')
    .filter({ hasText: 'Cerrar todas' })
    .filter({ visible: true })
    .first()
    .click();
  await p.waitForTimeout(700);
  const d = p
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ visible: true });
  if (await d.count()) {
    console.log(
      'pregunta',
      (await d.first().innerText()).replace(/\s+/g, ' ').slice(0, 260),
    );
    await p.screenshot({
      path: path.join(require('./comun').RECORRIDOS, 'cerrar-todas.png'),
    });
    const bs = d.first().locator('button').filter({ visible: true });
    console.log(JSON.stringify(await bs.allInnerTexts()));
    await bs
      .filter({ hasText: /Descartar|Cerrar|Salir/ })
      .last()
      .click();
    await p.waitForTimeout(900);
  }
  console.log('quedan', await p.locator('.dv-tab').count());
  await p.waitForTimeout(1500);
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
