/** Captura v37a: la verificación de seguridad no dice qué se está autorizando. */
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
  await go(s, '/payroll/runs');
  await p.locator('table tbody tr').filter({ visible: true }).first().click();
  await p.waitForTimeout(2500);
  const d = p.locator('[role="dialog"]').filter({ visible: true }).first();
  console.log('diálogo', await d.count());
  if (await d.count()) {
    console.log((await d.innerText()).replace(/\s+/g, ' '));
    await mark(
      d.getByText('Acción protegida'),
      '¿Cuál? El texto es el mismo para ver salarios, aprobar la nómina, pagar a un proveedor o cambiar un rol',
      RED,
      'derecha',
    );
    await p.screenshot({
      path: path.join(
        require('./comun').SHOTS,
        'v37a-la-verificacion-no-dice-que-autorizas.png',
      ),
    });
  }
  await s.save();
  await b.close();
})().catch((x) => {
  console.error('FALLÓ', String(x.message).slice(0, 300));
  process.exit(1);
});
