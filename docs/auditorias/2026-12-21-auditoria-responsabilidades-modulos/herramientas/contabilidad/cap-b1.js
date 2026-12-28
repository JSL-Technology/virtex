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
const B = datos('base');
tomas('Conta33', 'owner', {
  async asientos(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(900);
    const f = p
      .locator('tbody tr')
      .filter({ visible: true })
      .filter({ hasText: 'Contabilizado' })
      .first();
    await mark(
      f.locator('td').last().locator('a, button'),
      'Los tres puntos no abren un menú: abren el asiento',
      RED,
      'abajo',
    );
    await foto('c12a-asientos-sin-buscar-ni-filtrar');
    const filaManual = fila(p, /QA- /)
      .filter({ hasText: 'Contabilizado' })
      .first();
    await filaManual.click({ button: 'right' });
    await p.waitForTimeout(500);
    const rev = texto(p, 'Revertir').last();
    console.log('revertir visible', await rev.count());
    await mark(
      rev,
      '«Revertir» solo existe con el botón derecho',
      RED,
      'derecha',
    );
    await foto('c12c-revertir-solo-con-el-boton-derecho');
    await p.keyboard.press('Escape');
  },
  async diario(s, foto) {
    const p = s.page;
    await go(s, '/accounting/daily-journal');
    await p.waitForTimeout(900);
    await foto('c12b-libro-diario-la-misma-lista');
  },
  async politica(s, foto) {
    const p = s.page;
    await go(s, '#settings/approvals');
    await p.waitForTimeout(1200);
    await foto('c02a-politica-desde-100000');
  },
  async saltada(s, foto) {
    const p = s.page;
    await go(s, '/accounting/daily-journal');
    const q = p
      .getByPlaceholder(/Buscar/)
      .filter({ visible: true })
      .last();
    await q.fill('Honorarios');
    await p.waitForTimeout(1500);
    await foto('c02b-300000-contabilizados-sin-aprobar');
  },
  async cuentaInactiva(s, foto) {
    const p = s.page;
    await go(s, '/accounting/chart-of-accounts');
    await p
      .getByPlaceholder(/Buscar por código/)
      .last()
      .fill('5410');
    await p.waitForTimeout(1200);
    await mark(
      fila(p, '5410'),
      'Inactiva, y aun así recibió un asiento de 700 después',
      RED,
      'abajo',
    );
    await foto('c04a-cuenta-inactiva');
    await go(s, '/accounting/daily-journal');
    const q = p
      .getByPlaceholder(/Buscar/)
      .filter({ visible: true })
      .last();
    await q.fill('GENERAL-2026-000172');
    await p.waitForTimeout(1500);
    await foto('c04b-asiento-contabilizado-en-la-cuenta-inactiva');
  },
  async presupuesto(s, foto) {
    const p = s.page;
    await go(s, '/accounting/variance-analysis');
    await p.waitForTimeout(900);
    await mark(
      fila(p, '5400'),
      'Real: 18,000. El estado de resultados dice 36,000',
      RED,
      'abajo',
    );
    await foto('c05a-variaciones-ve-la-mitad-del-gasto');
    await go(s, `/accounting/budgets/${B.budget}`);
    await p.waitForTimeout(900);
    await foto('c05b-presupuesto-mezcla-ingreso-y-gasto');
  },
  async diarios(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journals');
    await p.waitForTimeout(700);
    for (const c of ['ACT-FIJOS', 'AJU-INF'])
      await mark(
        fila(p, c).locator('td').last().locator('button'),
        c === 'AJU-INF'
          ? 'Dos diarios que usa el propio producto se pueden eliminar'
          : '',
        RED,
        'abajo',
      ).catch((e) => console.log(c, e.message.split('\n')[0]));
    await foto('c10a-diarios-del-producto-que-se-pueden-eliminar');
  },
  async nuevo(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries/new');
    await p.waitForTimeout(900);
    const sel = p.locator('#journalId').filter({ visible: true }).last();
    const o = await sel.locator('option').allInnerTexts();
    console.log('diarios que ofrece', o.length - 1, o.join(' | '));
    await sel.evaluate((el) => {
      el.size = 14;
      el.style.height = 'auto';
      el.style.position = 'relative';
      el.style.zIndex = 50;
    });
    await mark(
      sel,
      'Ofrece los 13 diarios, también ventas, nómina y cierre',
      RED,
      'derecha',
    );
    await foto('c10b-el-asiento-manual-ofrece-todos-los-diarios');
  },
  async vista(s, foto) {
    const p = s.page;
    await go(s, `/accounting/journal-entries/${datos('tipo').id}/edit`);
    await p.waitForTimeout(1200);
    await foto('c13a-el-asiento-solo-se-ve-en-un-formulario');
    await go(
      s,
      `/accounting/journal-entries/${datos('aprobacion').directo.id}/edit`,
    );
    await p.waitForTimeout(1200);
    await foto('c13b-asiento-pendiente-no-se-corrige-ni-se-retira');
  },
});
