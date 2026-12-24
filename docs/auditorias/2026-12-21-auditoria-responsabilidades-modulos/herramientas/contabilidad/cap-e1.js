/** Últimas tomas: enlace roto de la bandeja, estados sin comparativo, ajustes de cierre sin ejercicio, asiento aprobado sin reversión. */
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
  GREEN,
} = require('./captura');
const ruta = (p) => p.url().replace(/^.*?\/\/[^/]+/, '');
const panelTexto = async (p) =>
  (
    await p
      .locator('.dv-content-container')
      .filter({ visible: true })
      .last()
      .innerText()
  )
    .replace(/\s+/g, ' ')
    .slice(0, 420);
const lista = {
  async enlace(s, foto) {
    const p = s.page;
    await go(s, '/approvals');
    await p.waitForTimeout(1200);
    const items = p
      .locator('a')
      .filter({ hasText: /^\s*Asientos contables\s*$/ })
      .filter({ visible: true });
    console.log(
      'enlaces a asientos en la bandeja:',
      await items.count(),
      '| destino',
      await items
        .first()
        .getAttribute('href')
        .catch(() => null),
    );
    await items.first().click();
    await p.waitForTimeout(2500);
    console.log('llega a', ruta(p), '|', await panelTexto(p));
    await foto('c02e-el-enlace-al-asiento-no-lleva-a-ninguna-parte');
  },
  async resultados(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/income-statement');
    await p.waitForTimeout(1500);
    console.log(await panelTexto(p));
    await foto('x-c33-resultados');
  },
  async balance(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/balance-sheet');
    await p.waitForTimeout(1500);
    console.log(await panelTexto(p));
    await foto('x-c33-balance');
  },
  async exportar(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/balance-sheet');
    await p.waitForTimeout(1200);
    await button(p, 'Exportar').last().click();
    await p.waitForTimeout(700);
    await foto('x-c33-exportar');
    await p.keyboard.press('Escape');
  },
  async politicas(s, foto) {
    const p = s.page;
    await go(s, '/accounting/periods');
    await p.evaluate(() => {
      window.location.hash = 'settings/accounting-policies';
    });
    await p.waitForTimeout(2000);
    const main = p.locator('main.sm-content');
    console.log(
      (await main.innerText().catch(() => 'sin modal'))
        .replace(/\s+/g, ' ')
        .slice(0, 1800),
    );
    await foto('x-c35-politicas');
  },
};
tomas('Conta33', 'owner', lista);
