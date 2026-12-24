/** Conta33P: el evento «Asiento contabilizado» del diseñador, sus ejecuciones y el enlace al asiento. */
const { tomas, fila, mark, go, RED, AMBER } = require('./captura');
const lee = (p, ruta) =>
  p.evaluate(async (r) => {
    const x = await fetch('http://localhost:3000/api/v1' + r, {
      credentials: 'include',
    });
    return x.json();
  }, ruta);
tomas('Conta33P', 'owner', {
  async c41a(s, foto) {
    const p = s.page;
    const def = await lee(p, '/workflow-engine/definitions');
    const l = Array.isArray(def) ? def : (def.items ?? def.data);
    const w = l.find((x) => /Revisar cada asiento/.test(x.name));
    await go(s, `/workflows/${w.id}/edit`);
    await p.waitForTimeout(2300);
    const ev = p
      .locator('select')
      .filter({ hasText: /Asiento contabilizado/ })
      .filter({ visible: true });
    await ev.last().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(400);
    await mark(ev.last(), 'El evento que ofrece el diseñador', RED, 'arriba');
    await mark(
      p.getByText(/cada evento inicia/).filter({ visible: true }),
      'La promesa',
      AMBER,
      'abajo',
    );
    await foto('c41a-el-disenador-promete-una-ejecucion-por-asiento');
  },
  async c41b(s, foto) {
    const p = s.page;
    await go(s, '/workflow-instances');
    await p.waitForTimeout(1500);
    const l = fila(p, /Revisar cada asiento/).first();
    await mark(
      l,
      'Cuatro asientos contabilizados, una ejecución: la del que pasó por aprobación',
      RED,
      'abajo',
    );
    await foto('c41b-solo-corre-con-el-asiento-aprobado');
  },
  async c41c(s, foto) {
    const p = s.page;
    await go(s, '/workflow-instances');
    await p.waitForTimeout(1500);
    await fila(p, /Revisar cada asiento/)
      .first()
      .locator('.wfr__subject a')
      .first()
      .click();
    await p.waitForTimeout(2200);
    await mark(
      p
        .getByText(/^\s*\/journal-entries\//)
        .filter({ visible: true })
        .last(),
      'La dirección correcta empieza por /accounting',
      RED,
      'derecha',
    );
    await foto('c41c-el-enlace-del-flujo-no-lleva-al-asiento');
  },
});
