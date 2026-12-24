const {
  tomas,
  fila,
  texto,
  mark,
  nota,
  go,
  action,
  button,
  RED,
  AMBER,
  GREEN,
  toast,
  datos,
} = require('./captura');
const bajar = async (p, loc) => {
  await loc.first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(250);
};
tomas('Conta33', 'owner', {
  async resultados(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/income-statement');
    const r = texto(
      p,
      /Resultado neto|Pérdida neta|Utilidad neta|Resultado del/,
    ).last();
    await bajar(p, r);
    await mark(r.locator('xpath=..'), '', RED);
    await nota(
      r.locator('xpath=..'),
      'Estado de resultados: pérdida de 926,256. El alquiler de 77,000 no aparece',
      RED,
      'arriba',
    );
    await foto('c01a-resultados-sin-el-gasto-de-77000');
  },
  async balance(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/balance-sheet');
    const r = texto(p, 'Resultado del ejercicio').last();
    await bajar(p, r);
    await mark(r.locator('xpath=..'), '', RED);
    await nota(
      r.locator('xpath=..'),
      'Balance: la misma pérdida es de 1,003,256',
      RED,
      'abajo',
    );
    await foto('c01b-el-balance-dice-otra-cifra');
  },
  async flujo(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/cash-flow');
    await mark(texto(p, /Diferencia sin explicar/), '', RED);
    const pr = texto(p, 'Préstamos bancarios a corto plazo');
    await mark(pr.locator('xpath=..'), '', RED);
    await nota(
      pr.locator('xpath=..'),
      'Un préstamo de 500,000 contado como «capital de trabajo» de la operación',
      RED,
      'arriba',
    );
    await foto('c17a-flujo-prestamo-en-operacion');
    const inv = texto(p, /Actividades de inversión/).last();
    await bajar(p, inv);
    await p.mouse.move(900, 500);
    await p.mouse.wheel(0, 300);
    await p.waitForTimeout(400);
    await nota(
      inv,
      'El camión de 240,000 ya se pagó y aquí no hay nada',
      RED,
      'derecha',
    );
    await foto('c17b-flujo-inversion-vacia-tras-pagar-el-camion');
  },
  async mayor(s, foto) {
    const p = s.page;
    await go(
      s,
      `/accounting/general-ledger/${datos('base').account}?from=2026-01-01&to=2026-12-31`,
    );
    await p.waitForTimeout(1200);
    const chip = p
      .locator('.count, .ls__count, vx-badge')
      .filter({ hasText: /^100$/ })
      .first();
    await mark(fila(p, /Saldo|01\/01\/2026/).first(), '', AMBER).catch(
      () => {},
    );
    await foto('c15a-mayor-del-anio-arriba');
    const ult = p
      .locator('main tbody tr, .dv-content-container tbody tr')
      .filter({ visible: true })
      .last();
    await ult.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    console.log('última fila:', (await ult.innerText()).replace(/\s+/g, ' '));
    await mark(
      ult,
      'Aquí se acaba la pantalla: faltan 60 movimientos y nada lo avisa',
      RED,
      'arriba',
    );
    await foto('c15b-mayor-cortado-en-100-lineas');
  },
  async dimension(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/balance-sheet');
    const sel = p
      .locator('vx-dimension-filter select')
      .filter({ visible: true });
    await sel.first().selectOption({ label: 'Centro de Costo' });
    await p.waitForTimeout(700);
    const n = await sel.count();
    console.log(
      'selects',
      n,
      (await sel.last().locator('option').allInnerTexts()).join('|'),
    );
    const o = await sel.last().locator('option').allInnerTexts();
    await sel
      .last()
      .selectOption({ label: o.find((t) => /ADM|Adminis/.test(t)) });
    await p.waitForTimeout(500);
    await action(p, 'Actualizar').last().click();
    await p.waitForTimeout(1800);
    await foto('c19a-balance-por-centro-de-costo-no-cuadra');
  },
  async terceros(s, foto) {
    const p = s.page;
    await go(s, '/accounting/partner-ledger');
    const c = p.getByPlaceholder('Elige un cliente').last();
    await c.click();
    await c.fill('QA- Colmado');
    await p.waitForTimeout(1200);
    await p.getByRole('option').filter({ visible: true }).first().click();
    await p.waitForTimeout(1800);
    await foto('c08b-mayor-de-terceros-13600');
    await go(s, '/reports/aging/receivables');
    await p.waitForTimeout(800);
    await foto('c08c-la-antiguedad-si-detecta-la-diferencia');
  },
});
