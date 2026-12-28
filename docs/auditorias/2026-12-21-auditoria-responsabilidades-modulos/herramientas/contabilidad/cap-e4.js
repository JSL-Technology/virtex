/** Conta33: la IR-2 deja elegir el mes de cierre que el mayor no admite. */
const { tomas, fila, texto, mark, nota, go, RED } = require('./captura');
tomas('Conta33', 'owner', {
  async ir2(s, foto) {
    const p = s.page;
    await go(s, '/reports/fiscal-returns');
    await p.waitForTimeout(1600);
    const panel = p
      .locator('section.fr-detail')
      .filter({
        has: p.getByRole('heading', { name: /IR-2 · Declaración anual/ }),
      })
      .first();
    await panel.scrollIntoViewIfNeeded();
    const sel = panel.locator('select').first();
    await sel.evaluate((e) => {
      e.size = e.options.length;
      e.style.height = 'auto';
      e.style.overflow = 'visible';
      e.scrollIntoView({ block: 'center' });
    });
    await p.waitForTimeout(400);
    console.log('meses:', (await sel.innerText()).replace(/\s+/g, ' '));
    await mark(
      sel,
      'La declaración anual admite cuatro cierres; el mayor, solo diciembre',
      RED,
      'derecha',
    );
    await foto('c35c-la-declaracion-ofrece-cierres-que-el-mayor-no-admite');
  },
});
