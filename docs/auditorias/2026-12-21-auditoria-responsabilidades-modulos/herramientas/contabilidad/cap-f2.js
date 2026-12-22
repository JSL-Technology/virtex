/** Conta33P, tablero de inicio: la alerta de agotados y la actividad de un asiento pendiente. */
const { tomas, mark, nota, go, RED } = require('./captura');
tomas('Conta33P', 'owner', {
  async v34a(s, foto) {
    const p = s.page;
    await go(s, '/overview');
    await p.waitForTimeout(1800);
    const li = p
      .locator('app-alerts-panel li.alert-item')
      .filter({ hasText: /agotados/ })
      .first();
    await li.scrollIntoViewIfNeeded();
    await li.locator('a.alert-action').click();
    await p.waitForTimeout(2500);
    console.log('tras pulsar sigue en', p.url().replace(/^.*\/e\/[^/]+/, ''));
    await mark(
      li,
      'Tras pulsar «Revisar» no ocurre nada: /inventory no existe en el cliente',
      RED,
      'arriba',
    );
    await foto('v34a-revisar-agotados-no-hace-nada');
  },
  async c41d(s, foto) {
    const p = s.page;
    await go(s, '/overview');
    await p.waitForTimeout(1800);
    const t = p
      .locator('app-recent-activity')
      .getByText(/Asiento sin número contabilizado/)
      .filter({ visible: true })
      .first();
    await t.scrollIntoViewIfNeeded();
    await p.waitForTimeout(400);
    await mark(
      t,
      'Pendiente de aprobación, todavía sin contabilizar',
      RED,
      'derecha',
    );
    await foto('c41d-un-asiento-pendiente-figura-como-contabilizado');
  },
});
