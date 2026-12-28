/** Conta33P: lista de cierre de diciembre con el devengo que nadie puede revertir. */
const { tomas, fila, texto, mark, nota, go, RED, datos } = require('./captura');
const D = datos('devengo');
tomas('Conta33P', 'owner', {
  async lista(s, foto) {
    const p = s.page;
    await go(s, '/accounting/closing/checklist');
    await p.waitForTimeout(1200);
    const sel = p.locator('select').filter({ visible: true }).last();
    await sel
      .selectOption(D.periodo)
      .catch(async () => sel.selectOption({ label: 'Diciembre 2026' }));
    await p.waitForTimeout(1800);
    const t = texto(p, /Devengos pendientes de revertir/);
    console.log('coincidencias', await t.count());
    for (let i = 0; i < Math.min(4, await t.count()); i += 1)
      console.log(
        '-',
        (await t.nth(i).innerText()).replace(/\s+/g, ' ').slice(0, 200),
      );
    if (await t.count())
      await mark(
        t.first(),
        'Pide revertir un ajuste que ni la tarea automática ni una persona pueden revertir',
        RED,
        'derecha',
      );
    await foto('c34b-el-cierre-pide-revertir-lo-que-no-se-puede');
  },
  async menu(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(1200);
    const f = fila(p, new RegExp(D.numero)).first();
    await f.scrollIntoViewIfNeeded();
    await f.locator('td').nth(2).click({ button: 'right' });
    await p.waitForTimeout(600);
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
    await foto('x-c34-menu');
    await p.keyboard.press('Escape');
  },
});
