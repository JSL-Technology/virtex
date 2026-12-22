/** Conta33: estado de resultados sin comparativo ni detalle; ajustes contables sin fecha de cierre del ejercicio; convención de depreciación fuera de Activos. */
const {
  tomas,
  fila,
  texto,
  mark,
  nota,
  go,
  button,
  RED,
  AMBER,
} = require('./captura');
tomas('Conta33', 'owner', {
  async resultados(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/income-statement');
    await p.waitForTimeout(1500);
    const imp = texto(p, /^\s*843,000\.00\s*$/).last();
    await nota(
      imp,
      'Una sola columna: sin período anterior ni presupuesto',
      RED,
      'arriba',
    );
    await mark(
      texto(p, /Alquileres/).last(),
      'La cuenta no lleva a su mayor',
      RED,
      'derecha',
    );
    await mark(
      button(p, 'Exportar').last(),
      'Solo CSV: ni PDF ni impresión',
      RED,
      'abajo',
    );
    await foto('c33a-estado-de-resultados-sin-comparar-ni-abrir');
  },
  async politicas(s, foto) {
    const p = s.page;
    await go(s, '/accounting/periods');
    await p.evaluate(() => {
      window.location.hash = 'settings/accounting-policies';
    });
    await p.waitForTimeout(1800);
    const t = p
      .locator('main.sm-content')
      .getByText('Cierre del ejercicio', { exact: true })
      .filter({ visible: true })
      .first();
    await t.scrollIntoViewIfNeeded();
    await p.waitForTimeout(400);
    await p.evaluate(() => {
      const m = document.querySelector('main.sm-content');
      const s2 = [m, ...m.querySelectorAll('*')].find(
        (e) =>
          e.scrollHeight > e.clientHeight + 40 &&
          getComputedStyle(e).overflowY !== 'visible',
      );
      s2?.scrollBy(0, 260);
    });
    await p.waitForTimeout(400);
    await nota(
      t,
      'Aquí falta la fecha de cierre del ejercicio: siempre es enero–diciembre',
      RED,
      'derecha',
    );
    await foto('c35a-ajustes-sin-fecha-de-cierre-del-ejercicio');
  },
  async convencion(s, foto) {
    const p = s.page;
    await go(s, '/accounting/periods');
    await p.evaluate(() => {
      window.location.hash = 'settings/accounting-policies';
    });
    await p.waitForTimeout(1800);
    const t = p
      .locator('main.sm-content')
      .getByText('Convención de depreciación de los activos nuevos')
      .filter({ visible: true })
      .first();
    await mark(
      t,
      'La depreciación se configura bajo «Ventas, compras, caja y bancos»',
      AMBER,
      'arriba',
    );
    await foto('c32d-la-depreciacion-bajo-ventas-compras-caja-y-bancos');
  },
});
