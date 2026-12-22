const {
  tomas,
  fila,
  texto,
  mark,
  go,
  action,
  RED,
  AMBER,
  GREEN,
  toast,
} = require('./captura');
tomas('Conta33P', 'owner', {
  async periodos(s, foto) {
    await go(s, '/accounting/periods');
    await mark(
      fila(s.page, 'enero de 2016'),
      'Año creado por un asiento que fue RECHAZADO',
      RED,
      'abajo',
    );
    await foto('c07a-anio-2016-creado-por-un-asiento-rechazado');
    const f = fila(s.page, 'enero de 2026');
    await f.first().scrollIntoViewIfNeeded();
    await s.page.mouse.move(900, 600);
    await s.page.mouse.wheel(0, 260);
    await s.page.waitForTimeout(400);
    await mark(
      f,
      'Enero de 2026 ya no se puede cerrar: antes hay que cerrar 24 meses',
      RED,
      'abajo',
    );
    await foto('c07b-enero-2026-espera-al-2016');
  },
  async cuentas(s, foto) {
    await go(s, '/accounting/chart-of-accounts');
    await s.page
      .getByPlaceholder(/Buscar por código/)
      .last()
      .fill('1130');
    await s.page.waitForTimeout(1200);
    await mark(
      fila(s.page, '1130'),
      'Clientes, la cuenta de cada factura, quedó inactiva tras fusionarla',
      RED,
      'abajo',
    );
    await foto('c03b-clientes-inactiva-tras-la-fusion');
  },
});
