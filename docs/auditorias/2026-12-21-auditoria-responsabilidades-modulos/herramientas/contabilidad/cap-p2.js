const {
  tomas,
  fila,
  texto,
  mark,
  go,
  action,
  RED,
  AMBER,
  GREEN,
  toast,
} = require('./captura');
const fs = require('fs');
tomas('Conta33P', 'owner', {
  async libro(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/trial-balance');
    await mark(
      p.locator('main table, .dv-content-container table').last(),
      'ANTES de cambiar el libro por defecto',
      GREEN,
    );
    await foto('c06a-balanza-antes-de-cambiar-el-libro');
    await go(s, '/accounting/ledgers');
    await fila(p, 'QA- Libro fiscal')
      .locator('a, button')
      .filter({ hasText: 'Editar' })
      .first()
      .click();
    await p.waitForTimeout(1500);
    const box = p.locator('#isDefault').last();
    await box.check();
    await mark(
      box.locator('xpath=..'),
      'Una casilla. Ningún aviso de lo que implica',
      RED,
      'derecha',
    );
    await foto('c06b-una-casilla-cambia-el-libro-de-todos-los-informes');
    await action(p, 'Guardar libro').last().click();
    await p.waitForTimeout(2500);
    console.log(
      'tras guardar:',
      p.url().replace(/.*\/e\/[^/]+/, ''),
      (await p.locator('app-toast').allInnerTexts()).join(' | ').slice(0, 200),
      'diálogos',
      await p.locator('[role="dialog"]').filter({ visible: true }).count(),
    );
    await go(s, '/reports/financial-statements/trial-balance');
    await foto('c06c-balanza-vacia-despues-del-cambio');
    await go(s, '/reports/financial-statements/balance-sheet');
    await foto('c06d-balance-en-cero-despues-del-cambio');
  },
});
