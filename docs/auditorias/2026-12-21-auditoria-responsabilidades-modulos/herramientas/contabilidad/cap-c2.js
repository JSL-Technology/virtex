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
const A = datos('cuentas-Conta33P');
tomas('Conta33P', 'owner', {
  async plan(s, foto) {
    const p = s.page;
    await go(s, '/accounting/chart-of-accounts');
    const q = p.getByPlaceholder(/Buscar por código/).last();
    await q.fill('');
    await p.waitForTimeout(1200);
    await mark(
      texto(p, /Mostrando \d+ cuentas/).last(),
      'La empresa tiene más de 60 cuentas',
      RED,
      'arriba',
    );
    await foto('c16a-plan-de-cuentas-abre-con-cinco');
  },
  async segmentos(s, foto) {
    const p = s.page;
    await go(s, '/accounting/chart-of-accounts/segments-configuration');
    await p.waitForTimeout(1000);
    await foto('c16b-segmentos-editables-con-cuentas-creadas');
  },
  async libros(s, foto) {
    const p = s.page;
    await go(s, '/accounting/ledgers');
    await p.waitForTimeout(800);
    const m = p
      .locator('nav.sidebar a.menu-item')
      .filter({ hasText: 'Multilibros' });
    await m.scrollIntoViewIfNeeded();
    await mark(m, '«Multilibros»', RED, 'derecha');
    await mark(
      p.locator('.dv-content-container h1').filter({ visible: true }).last(),
      '«Libros contables»',
      RED,
      'abajo',
    );
    await foto('c22a-multilibros-o-libros-contables');
  },
  async libroNuevo(s, foto) {
    const p = s.page;
    await go(s, '/accounting/ledgers/new');
    await p.waitForTimeout(800);
    await mark(
      p.locator('h1').filter({ visible: true }).last(),
      '«Nuevo libro mayor»: el mismo nombre que el informe',
      RED,
      'abajo',
    );
    await foto('c22b-nuevo-libro-mayor');
  },
  async inflacion(s, foto) {
    const p = s.page;
    await go(s, '/accounting/inflation-adjustment');
    await p.waitForTimeout(1000);
    await foto('c25a-ajuste-por-inflacion-no-se-aplica-y-error');
  },
  async terminos(s, foto) {
    const p = s.page;
    await go(s, '/masters/payment-terms');
    await p.waitForTimeout(900);
    await foto('c26a-condiciones-de-pago-no-es-un-maestro');
  },
  async monedas(s, foto) {
    const p = s.page;
    await go(s, '/masters/currencies');
    await p.waitForTimeout(900);
    await foto('c26b-monedas-solo-lectura');
  },
  async impuestos(s, foto) {
    const p = s.page;
    await go(s, '/masters/taxes');
    await p.waitForTimeout(900);
    await foto('c26c-impuestos-sin-editar');
  },
  async mapeos(s, foto) {
    const p = s.page;
    await go(s, `/accounting/chart-of-accounts/${A['1120'].id}/edit`);
    await p.waitForTimeout(1200);
    const t = p
      .getByRole('tab', { name: /Mapeos/ })
      .filter({ visible: true })
      .last();
    await t.click();
    await p.waitForTimeout(500);
    await foto('c28a-mapeos-datos-que-nadie-lee');
  },
});
