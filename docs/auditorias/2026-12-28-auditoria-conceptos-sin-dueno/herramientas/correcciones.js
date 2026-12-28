/**
 * Los hallazgos ya corregidos, en vivo: la misma pregunta del hallazgo y lo que contesta ahora. Navegador real y datos QA-.
 *   AUDITORIA_DIR=… QA_PASSWORD=… node correcciones.js [aprobacion disenador antiguedad afavor]
 *
 * `aprobacion` deja un flujo QA- con su solicitud; `afavor`, una factura cobrada y devuelta en parte.
 */
const { VERDE, list, enVivo, go, mark } = require('./en-vivo');

const PROCESO = 'QA- Autorizar un viaje (con importe)';
const breve = (r) => ({ auxiliar: r.totals.total, aFavor: r.totals.inFavour, mayor: r.controlAccountBalance, diferencia: r.controlAccountDifference });

enVivo(async ({ session, page, step, shot, call }) => {
  const proceso = async () => {
    const roles = list(await call('GET', '/workflow-engine/assignable-roles'));
    const found = list(await call('GET', '/workflow-engine/definitions')).find((item) => item.name === PROCESO);
    const def = found ?? (await call('POST', '/workflow-engine/definitions', {
      name: PROCESO,
      graph: {
        variables: [
          { name: 'total_de_dias', label: 'Días de viaje', type: 'number', required: true },
          { name: 'costo', label: 'Costo del viaje', type: 'amount', decisionAmount: true, required: true },
        ],
        nodes: [
          { id: 's', type: 'start', name: 'Solicitud' },
          { id: 't', type: 'approval', name: 'Autorizar el viaje', config: { assigneeRoleId: roles.find((role) => /admin/i.test(role.name))?.id ?? roles[0].id } },
          { id: 'f', type: 'end', name: 'Autorizado' },
          { id: 'n', type: 'end', name: 'Negado' },
        ],
        edges: [
          { id: 'e1', from: 's', to: 't' },
          { id: 'e2', from: 't', to: 'f', outcome: 'approve' },
          { id: 'e3', from: 't', to: 'n', outcome: 'reject' },
        ],
      },
      trigger: { mode: 'manual' },
    }));
    if (def.status !== 'PUBLISHED') await call('POST', `/workflow-engine/definitions/${def.id}/publish`, { acknowledgeWarnings: true });
    return def;
  };

  await step('aprobacion', async () => {
    const def = await proceso();
    await call('POST', `/workflow-engine/definitions/${def.id}/start`, { context: { total_de_dias: 12, costo: 185000 }, subject: { label: 'QA- Viaje al congreso' } });
    await go(session, '/approvals');
    const row = page.locator('tr, li, article').filter({ hasText: 'Viaje al congreso' }).first();
    await row.waitFor({ timeout: 15000 });
    await mark(row, 'Quien aprueba ve lo que cuesta: el proceso dice cuál es el importe', VERDE, 'abajo');
    await shot('sdv-06-aprobacion-con-su-importe');
    return { fila: (await row.innerText()).replace(/\s+/g, ' ') };
  });

  await step('disenador', async () => {
    const def = await proceso();
    await go(session, `/workflows/${def.id}/edit`);
    const field = page.locator('app-workflow-variables-editor');
    await field.waitFor({ timeout: 20000 });
    await field.scrollIntoViewIfNeeded();
    await shot('sdv-06-el-proceso-dice-cual-es');
    return { variables: (await field.innerText()).replace(/\s+/g, ' ').slice(0, 300) };
  });

  await step('antiguedad', async () => {
    const day = '2026-12-24';
    await go(session, '/reports/aging/receivables');
    const field = page.locator('#agingAsOf');
    await field.waitFor({ timeout: 15000 });
    await field.fill('24/12/2026');
    await field.press('Enter');
    await field.press('Tab');
    await page.waitForTimeout(1500);
    await mark(page.locator('.control-tieout').first(), 'Al 24 de diciembre: las facturas y el mayor, los dos como estaban ese día', VERDE, 'abajo');
    await shot('sdv-07-antiguedad-de-un-dia-pasado');
    return { hoy: breve(await call('GET', '/customer-payments/aging')), [day]: breve(await call('GET', `/customer-payments/aging?asOfDate=${day}`)) };
  });

  await step('afavor', async () => {
    const [customer] = list(await call('GET', '/customers?search=Colmado'));
    const [bank] = list(await call('GET', '/treasury/bank-accounts'));
    const today = (await call('GET', '/customer-payments/aging')).asOfDate;
    if (!(await call('GET', '/customer-payments/aging')).totals.inFavour) {
      // Con un RNC y una numeración inventados: sin ellos la empresa no factura ni acredita.
      await call('PATCH', '/organizations/profile', { taxId: '999999992' });
      if (!list(await call('GET', '/einvoicing/regime/ranges')).some((range) => range.documentType === 'B04' && range.isActive)) {
        await call('POST', '/einvoicing/regime/ranges', { documentType: 'B04', startsAt: 1, endsAt: 100, validUntil: '2027-12-31' });
      }
      const issued = list(await call('GET', '/invoices?limit=50')).find((item) => item.status === 'Paid' && item.type === 'INVOICE' && item.customerId === customer.id);
      let invoice = issued && (await call('GET', `/invoices/${issued.id}`));
      if (!invoice) {
        invoice = await call('POST', '/invoices', {
          customerId: customer.id, issueDate: today, dueDate: today,
          lineItems: [{ description: 'QA- Servicio devuelto', quantity: 1, unitPrice: 500, taxRate: 0 }],
        });
        await call('POST', '/customer-payments', { customerId: customer.id, paymentDate: today, bankAccountId: bank.id, amountReceived: invoice.netReceivable, lines: [{ invoiceId: invoice.id, amount: invoice.netReceivable }] });
      }
      await call('POST', `/invoices/${invoice.id}/credit-note`, { reason: 'QA- Devolución en parte', items: [{ lineId: invoice.lineItems[0].id, quantity: 0.2 }] });
    }
    await go(session, '/reports/aging/receivables');
    await page.locator('.aging-table').waitFor({ timeout: 15000 });
    await mark(page.locator('.control-tieout').first(), 'Lo que la empresa le debe al cliente está dicho, y el reporte cuadra', VERDE, 'abajo');
    await shot('sdv-07-a-favor-del-cliente');
    return breve(await call('GET', '/customer-payments/aging'));
  });
});
