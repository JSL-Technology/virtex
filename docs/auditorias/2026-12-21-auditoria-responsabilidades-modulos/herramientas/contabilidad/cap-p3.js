const {
  DIR,
  tomas,
  fila,
  texto,
  mark,
  go,
  action,
  button,
  RED,
  AMBER,
  GREEN,
  toast,
  datos,
} = require('./captura');
tomas('Conta33P', 'owner', {
  async factura(s, foto) {
    const p = s.page;
    const api = await import('./api.mjs');
    const o = await api.persona('Conta33P', 'owner');
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const cli = api.lista((await o.get('/customers')).json)[0];
    const f = await o.post('/invoices', {
      issue: false,
      customerId: cli.id,
      issueDate: hoy,
      dueDate: hoy,
      fiscalDocumentType: 'B02',
      lineItems: [
        {
          description: 'QA- Servicio',
          quantity: 1,
          unitPrice: 1000,
          taxRate: 0.18,
          taxTreatment: 'TAXED',
          isService: true,
        },
      ],
    });
    console.log(
      'borrador → HTTP',
      f.status,
      f.json?.status,
      f.key ?? '',
      JSON.stringify(f.json?.fieldErrors ?? '').slice(0, 200),
    );
    await go(s, `/invoices/${f.json.id}`);
    await action(p, 'Emitir comprobante').first().click();
    const linea = p
      .getByText(/está bloqueada para nuevas transacciones/)
      .filter({ visible: true })
      .first();
    await linea.waitFor();
    await mark(
      linea,
      'Desde la fusión de cuentas, la empresa no puede emitir ninguna factura',
      RED,
      'arriba',
    );
    await foto('c03c-no-se-puede-emitir-ninguna-factura');
  },
  async gastoAbierto(s, foto) {
    const p = s.page;
    await go(s, '/reports/financial-statements/trial-balance');
    await mark(
      fila(p, '5300'),
      'Una cuenta de gasto que empieza 2026 con saldo: el cierre de 2025 no la vio',
      RED,
      'abajo',
    );
    await foto('c01d-gasto-con-saldo-inicial-tras-el-cierre-anual');
  },
  async auditoria(s, foto) {
    const p = s.page;
    await go(s, `/accounting/audit-adjustments/${datos('ajuste').id}`);
    await foto('c30a-ajuste-de-auditoria-contabilizado-sin-evidencia');
  },
});
