const {
  DIR,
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
const ab = `${DIR}/archivos/QA-asientos-punto-y-coma.csv`;
tomas('Conta33', 'owner', {
  async ordenados(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(700);
    await p
      .locator('th')
      .filter({ hasText: 'Descripción' })
      .filter({ visible: true })
      .last()
      .click();
    await p.waitForTimeout(1500);
    let vistos = 0;
    for (
      let i = 0;
      i < 6 && !(vistos = await fila(p, /300,000\.00/).count());
      i += 1
    ) {
      await p
        .locator('vx-pager button')
        .filter({ visible: true })
        .last()
        .click();
      await p.waitForTimeout(1200);
    }
    const f = fila(p, /300,000\.00/).filter({ hasText: 'Contabilizado' });
    console.log('filas de 300,000', vistos, 'contabilizadas', await f.count());
    await f.first().scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await foto('c02c-asientos-de-300000-contabilizados');
  },
  async revertir(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(900);
    const f = fila(p, /QA- Asiento manual en la cuenta de clientes/).first();
    await f.scrollIntoViewIfNeeded();
    await f.locator('td').nth(2).click({ button: 'right' });
    await p.waitForTimeout(500);
    const rev = texto(p, 'Revertir asiento').last();
    await mark(
      rev,
      '«Revertir asiento» solo aparece con el botón derecho',
      RED,
      'derecha',
    );
    await foto('c12c-revertir-solo-con-el-boton-derecho');
    await p.keyboard.press('Escape');
  },
  async mayor(s, foto) {
    const p = s.page;
    const api = await import('./api.mjs');
    const o = await api.persona('Conta33', 'owner');
    const r = (
      await o.get(
        `/accounting/ledgers/general-ledger?accountId=${B.account}&startDate=2026-01-01&endDate=2026-12-31`,
      )
    ).json;
    const falta = r.totalLines - r.lines.length;
    console.log(
      'API: líneas',
      r.totalLines,
      'recibidas',
      r.lines.length,
      'más',
      r.hasMore,
      'faltan',
      falta,
      'saldo final',
      r.closingBalance ?? r.finalBalance,
    );
    await go(
      s,
      `/accounting/general-ledger/${B.account}?from=2026-01-01&to=2026-12-31`,
    );
    await p.waitForTimeout(1200);
    const ult = p
      .locator('.dv-content-container tbody tr')
      .filter({ visible: true })
      .last();
    await ult.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await mark(
      ult,
      `La pantalla acaba en 2,084,050.00 y el saldo final es otro: faltan ${falta} de ${r.totalLines} movimientos`,
      RED,
      'arriba',
    );
    await foto('c15b-mayor-cortado-en-100-lineas');
  },
  async lista(s, foto) {
    const p = s.page;
    await go(s, '/accounting/closing/checklist');
    await p.waitForTimeout(900);
    const sel = p.locator('select').filter({ visible: true }).last();
    console.log(
      'períodos',
      (
        await sel
          .locator('option')
          .allInnerTexts()
          .catch(() => [])
      )
        .slice(0, 14)
        .join('|'),
    );
    await foto('c18a-lista-de-cierre-de-enero');
    const l = texto(p, 'Resolver');
    console.log(
      'enlaces Resolver',
      await l.count(),
      await l.evaluateAll((a) =>
        a.map((x) => x.getAttribute('href')).join(' '),
      ),
    );
    if (await l.count()) {
      await l.first().click();
      await p.waitForTimeout(1500);
      await foto('c18b-resolver-lleva-a-la-lista-sin-filtrar');
    }
  },
  async importar(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries/import');
    await p.waitForTimeout(600);
    await p.locator('input[type=file]').last().setInputFiles(ab);
    const m = texto(p, /No se pudo procesar el archivo/).last();
    await m.waitFor();
    await mark(
      m,
      'Un CSV con «;» y coma decimal, como lo guarda Excel en español, no se puede leer',
      RED,
      'abajo',
    );
    await foto('c20a-csv-con-punto-y-coma-no-se-lee');
  },
  async aprobar(s, foto) {
    const p = s.page;
    await go(s, '/approvals');
    await p.waitForTimeout(1200);
    const f = p
      .locator('li, article, .inbox-item, .approval-row')
      .filter({ visible: true })
      .filter({ hasText: 'c35a65d0' })
      .last();
    await mark(
      f,
      'Quien aprueba RD$300,000 solo ve un código interno: ni concepto, ni cuentas, ni quién lo pidió',
      RED,
      'abajo',
    );
    await foto('c02d-aprobar-sin-ver-que-se-aprueba');
  },
  async doble(s, foto) {
    const p = s.page;
    await go(s, '/accounting/daily-journal');
    const q = p
      .getByPlaceholder(/Buscar/)
      .filter({ visible: true })
      .last();
    await q.fill('importados');
    await p.waitForTimeout(1500);
    await foto('c20b-el-mismo-archivo-importado-dos-veces');
    await q.fill('');
    await p.waitForTimeout(600);
  },
  async plantilla(s, foto) {
    const p = s.page;
    await go(s, `/accounting/entry-templates/${B.template}`);
    await p.waitForTimeout(900);
    const u = texto(p, 'Registrar un asiento con esta plantilla').last();
    await u.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await mark(
      u,
      'Usar la plantilla está al final del formulario que la edita',
      RED,
      'arriba',
    );
    await foto('c27a-usar-la-plantilla-dentro-de-su-edicion');
  },
  async capitaliza(s, foto) {
    const p = s.page;
    await go(s, `/accounting/fixed-assets/${B.asset}/capitalization`);
    await p.waitForTimeout(1200);
    await foto('c24c-la-compra-se-identifica-con-un-codigo-interno');
  },
  async fiscal(s, foto) {
    const p = s.page;
    await go(s, '/accounting/fixed-assets/tax-depreciation');
    await p.waitForTimeout(1000);
    await foto('c24a-depreciacion-fiscal-se-sale-del-panel');
  },
  async clase(s, foto) {
    const p = s.page;
    await go(
      s,
      `/accounting/fixed-assets/categories/${B.category}/revaluation`,
    );
    await p.waitForTimeout(1200);
    await foto('c24d-revaluacion-de-la-clase-error-y-guardar');
  },
  async buscador(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    const q = p.getByPlaceholder(/Buscar facturas/).first();
    await q.click();
    await q.fill('GENERAL-2026-000145');
    await p.waitForTimeout(1800);
    await foto('c29a-buscar-un-asiento-por-su-numero');
    await q.fill('Alquileres');
    await p.waitForTimeout(1800);
    await foto('c29b-buscar-una-cuenta-por-su-nombre');
    await p.keyboard.press('Escape');
  },
});
