/** Captura v20d: quien puede aprobar y pagar la nómina no puede elegir la cuenta. */
const { chromium } = require('playwright');
const path = require('path');
const { openAs } = require('./sesion');
const { go, mark, RED } = require('./marcas');
const E = require('./comun').empresas.Conta33;
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, E.auxiliar, {
    password: process.env.QA_PASSWORD_2,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  const neg = [];
  p.on('response', (r) => {
    if (r.status() === 403) neg.push(r.url().replace(/.*v1/, ''));
  });
  await go(s, '/payroll/runs');
  await p.locator('table tbody tr').filter({ visible: true }).first().click();
  await p.waitForTimeout(2500);
  const d = p.locator('[role="dialog"]').filter({ visible: true });
  if (await d.count()) {
    await d.locator('input[type="password"]').fill(process.env.QA_PASSWORD_2);
    await d.locator('button').filter({ visible: true }).last().click();
    await p.waitForTimeout(1800);
  }
  neg.length = 0;
  await p
    .locator('button')
    .filter({ hasText: 'Marcar como pagada' })
    .filter({ visible: true })
    .first()
    .click();
  await p.waitForTimeout(1200);
  console.log('denegado', neg.join(' | '));
  await mark(
    p.locator('.pay-panel select'),
    'Vacía: la lista de cuentas exige «treasury:view», y esta persona tiene los permisos de aprobar y de pagar la nómina',
    RED,
    'derecha',
  );
  await mark(p.locator('.pay-panel button.primary-button'), '', RED);
  await p.screenshot({
    path: path.join(
      require('./comun').SHOTS,
      'v20d-quien-paga-la-nomina-no-ve-las-cuentas.png',
    ),
  });
  await s.save();
  await b.close();
})().catch((x) => {
  console.error('FALLÓ', String(x.message).slice(0, 300));
  process.exit(1);
});
