/** Conta33 (propietario): tomas que faltaban de asientos, libros, fusión, categorías y presupuesto por centro de costo. */
const {
  DIR,
  tomas,
  fila,
  texto,
  mark,
  nota,
  go,
  button,
  RED,
  AMBER,
  GREEN,
  toast,
  datos,
} = require('./captura');
const fs = require('fs');
const A = datos('cuentas-Conta33');
const E = datos('asientos-sistema');
const elegir = async (p, inputId, busca) => {
  const c = p.locator(`#${inputId}`).filter({ visible: true }).last();
  await c.click();
  await p.keyboard.type(busca, { delay: 40 });
  await p.waitForTimeout(900);
  await p.locator('[role="option"]').filter({ visible: true }).first().click();
  await p.waitForTimeout(300);
};
tomas('Conta33', 'owner', {
  async compra(s, foto) {
    const p = s.page;
    await go(
      s,
      `/accounting/journal-entries/${E['vendor-bill-approved']}/edit`,
    );
    await p.waitForTimeout(900);
    const b = p.locator('.entry-locked').filter({ visible: true }).last();
    console.log(
      (await b.innerText()).replace(/\s+/g, ' '),
      '| enlaces',
      await b.locator('a').count(),
    );
    await mark(
      b,
      'Dice que se corrige desde el documento, pero no dice cuál es ni lo enlaza',
      RED,
      'abajo',
    );
    await foto('c14a-asiento-de-compra-sin-su-documento');
  },
  async mapa(s, foto) {
    const p = s.page;
    await go(
      s,
      `/accounting/journal-entries/${E['vendor-bill-approved']}/edit`,
    );
    await p.waitForTimeout(900);
    await button(p, 'Mapa de relaciones')
      .last()
      .click()
      .catch(async () =>
        p
          .locator('a')
          .filter({ hasText: 'Mapa de relaciones' })
          .filter({ visible: true })
          .last()
          .click(),
      );
    await p.waitForTimeout(2500);
    console.log(
      'mapa:',
      p.url().replace(/^.*?\/\/[^/]+/, ''),
      '|',
      (
        await p
          .locator('.dv-content-container')
          .filter({ visible: true })
          .last()
          .innerText()
      )
        .replace(/\s+/g, ' ')
        .slice(0, 500),
    );
    await foto('x-mapa-del-asiento-de-compra');
  },
  async aprobar(s, foto) {
    const p = s.page;
    await go(s, '/approvals');
    await p.waitForTimeout(1200);
    await mark(
      texto(p, /c35a65d0/).last(),
      'Quien aprueba RD$300,000 solo ve un código interno: ni concepto, ni cuentas, ni quién lo pidió',
      RED,
      'derecha',
    );
    await foto('c02d-aprobar-sin-ver-que-se-aprueba');
  },
  async factura(s, foto) {
    const p = s.page;
    await go(s, `/accounting/journal-entries/${E['invoice-issued']}/edit`);
    await p.waitForTimeout(900);
    const b = p.locator('.entry-locked').filter({ visible: true }).last();
    console.log(
      (await b.innerText()).replace(/\s+/g, ' '),
      '| enlaces',
      await b.locator('a').count(),
    );
    await mark(
      b,
      'El de una factura de venta sí enlaza su documento',
      GREEN,
      'abajo',
    );
    await foto('c14b-asiento-de-venta-con-su-documento');
  },
  async mayorClientes(s, foto) {
    const p = s.page;
    await go(
      s,
      `/accounting/general-ledger/${A['1130'].id}?from=2026-12-01&to=2026-12-31`,
    );
    await p.waitForTimeout(1200);
    const f = fila(p, /QA- Asiento manual en la cuenta de clientes/).first();
    await f.scrollIntoViewIfNeeded();
    await mark(f, '', RED);
    await nota(
      p.locator('h1').filter({ visible: true }).last(),
      'Asiento manual de 50,000 en la cuenta de clientes: ningún cliente los debe',
      RED,
      'derecha',
    );
    await foto('c08a-asiento-manual-en-la-cuenta-de-clientes');
  },
  async vacio(s, foto) {
    const p = s.page;
    const api = await import('./api.mjs');
    const o = await api.persona('Conta33', 'owner');
    const r = (
      await o.get(
        `/accounting/ledgers/general-ledger?accountId=${A['1210'].id}&startDate=2026-08-01&endDate=2026-08-31`,
      )
    ).json;
    console.log(
      'API 1210 agosto: inicial',
      r.openingBalance ?? r.initialBalance,
      'final',
      r.closingBalance ?? r.finalBalance,
      'líneas',
      r.lines.length,
    );
    await go(
      s,
      `/accounting/general-ledger/${A['1210'].id}?from=2026-08-01&to=2026-08-31`,
    );
    await p.waitForTimeout(1200);
    await nota(
      p.locator('h1').filter({ visible: true }).last(),
      `La cuenta tiene un saldo de ${Number(r.closingBalance ?? r.finalBalance).toLocaleString('en-US', { minimumFractionDigits: 2 })}, pero la pantalla no lo muestra`,
      RED,
      'derecha',
    );
    await foto('c15c-mayor-sin-movimientos-no-muestra-el-saldo');
  },
  async inactivas(s, foto) {
    const p = s.page;
    await go(s, '/accounting/chart-of-accounts');
    await p.waitForTimeout(900);
    const sel = p
      .locator('select.filter-select')
      .filter({ visible: true })
      .first();
    await sel.selectOption('INACTIVE');
    await p.waitForTimeout(700);
    console.log(
      'filas',
      await p.locator('tbody tr').filter({ visible: true }).count(),
    );
    await mark(
      sel,
      'Hay una cuenta inactiva (5410), pero el filtro no la encuentra',
      RED,
      'abajo',
    );
    await foto('c16c-filtro-inactivas-no-encuentra-la-cuenta-inactiva');
    await sel.selectOption('ALL');
  },
  async fusion(s, foto) {
    const p = s.page;
    await go(s, '/accounting/chart-of-accounts/merge');
    await p.waitForTimeout(700);
    await elegir(p, 'mergeSource', '1130');
    await elegir(p, 'mergeDestination', '1160');
    await button(p, 'Analizar')
      .last()
      .click()
      .catch(async () =>
        p
          .locator('.merge-actions button')
          .filter({ visible: true })
          .first()
          .click(),
      );
    await p.waitForTimeout(1500);
    console.log(
      (await p.locator('.merge-page').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 1500),
    );
    const h = p.locator('.merge-facts').filter({ visible: true }).last();
    await h.scrollIntoViewIfNeeded();
    await mark(h, '', RED);
    await nota(
      p.locator('.merge-card__title').filter({ visible: true }).nth(1),
      'El análisis no avisa de que el producto contabiliza cada factura y cada cobro en la cuenta que va a desaparecer',
      RED,
      'arriba',
    );
    await foto('c03a-la-vista-previa-no-avisa');
  },
  async categorias(s, foto) {
    const p = s.page;
    await go(s, '/accounting/fixed-assets/categories');
    await p.waitForTimeout(900);
    await foto('c24b-categorias-columnas-ilegibles');
  },
  async presupuesto(s, foto) {
    const p = s.page;
    const b = datos('presupuesto-dim');
    await go(s, `/accounting/budgets/${b.id}`);
    await p.waitForTimeout(1200);
    await foto('c05c-presupuesto-de-ventas-sin-su-centro-de-costo');
    await p
      .locator('#name, [formcontrolname="name"]')
      .filter({ visible: true })
      .last()
      .fill('QA- Publicidad de ventas (editado)');
    await button(p, 'Guardar').last().click();
    const t = await toast(p).catch(() => ({ text: '(sin aviso)' }));
    console.log('guardar:', t.text);
  },
  async recurrente(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(900);
    let f = fila(p, new RegExp(E['recurring-number'])).first();
    for (let i = 0; i < 5 && !(await f.count()); i += 1) {
      await p
        .locator('vx-pager button')
        .filter({ visible: true })
        .last()
        .click();
      await p.waitForTimeout(1000);
      f = fila(p, new RegExp(E['recurring-number'])).first();
    }
    await f.scrollIntoViewIfNeeded();
    await f.locator('td').nth(2).click({ button: 'right' });
    await p.waitForTimeout(500);
    console.log(
      'menú:',
      (
        await p
          .locator('[role="menu"], .context-menu, .cdk-overlay-pane')
          .filter({ visible: true })
          .last()
          .innerText()
          .catch(() => '')
      ).replace(/\s+/g, ' '),
    );
    await p.keyboard.press('Escape');
  },
  async diario(s, foto) {
    const p = s.page;
    await go(s, '/accounting/daily-journal');
    await p.waitForTimeout(700);
    const q = p
      .getByPlaceholder(/Buscar/)
      .filter({ visible: true })
      .last();
    await q.fill('importados');
    await p.waitForTimeout(1500);
    const n = await p
      .locator('.dv-content-container tbody tr')
      .filter({ visible: true })
      .count();
    const [d] = await Promise.all([
      p.waitForEvent('download', { timeout: 20000 }),
      button(p, 'Exportar').last().click(),
    ]);
    const ruta = `${DIR}/archivos/diario-exportado.csv`;
    await d.saveAs(ruta);
    const l = fs.readFileSync(ruta, 'utf8').trim().split('\n');
    console.log(
      'filas en pantalla',
      n,
      'líneas en el CSV',
      l.length - 1,
      '|',
      l[0].slice(0, 200),
    );
  },
});
