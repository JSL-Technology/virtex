/**
 * Capturas en vivo de lo que la persona configura y nada usa, o que cambia después de emitido. Navegador real y datos QA-.
 *   AUDITORIA_DIR=… QA_PASSWORD=… node capturas.js [plantillas proveedor empleado terminos emisor aprobacion permisos ayuda antiguedad rastro]
 *
 * Deja una carpeta, un archivo, un proveedor con su cuenta, un cliente y un flujo QA-: son datos de la empresa de prueba.
 * `emisor` cambia la dirección de la empresa, imprime la misma factura dos veces y la devuelve a como estaba.
 */
const { ROJO, list, enVivo, openAs, go, mark, path, SHOTS } = require('./en-vivo');

enVivo(async ({ browser, session, page, context, step, shot, call, secret }) => {
  await step('plantillas', async () => {
    const upload = (name, templateType) =>
      call('POST', '/documents/upload', null, {
        multipart: {
          ...(templateType ? { templateType } : {}),
          file: { name, mimeType: 'text/plain', buffer: Buffer.from('QA- Modelo de factura con el membrete nuevo de la empresa.\n') },
        },
      });
    const stamp = Date.now().toString().slice(-5);
    await upload(`QA- Modelo de factura ${stamp}.txt`, 'INVOICE');
    await go(session, '/documents/repository');
    await page.getByRole('tab', { name: 'Plantillas' }).click();
    await page.locator('tbody tr').first().waitFor({ timeout: 15000 });
    await mark(page.locator('tbody tr').filter({ hasText: stamp }).first().locator('select'), 'Clasificada como «Factura». Ninguna factura la usa', ROJO, 'arriba');
    await shot('sd-01-plantilla-de-factura-que-nadie-usa');

    const root = list(await call('GET', '/documents'));
    const folder = root.find((node) => /folder/i.test(node.kind) && node.name === 'Plantillas');
    await call('PATCH', `/documents/${folder.id}/rename`, { name: `Modelos ${stamp}` });
    await upload(`QA- Modelo de cotización ${stamp}.txt`, 'QUOTE');
    await go(session, '/documents/repository');
    await page.getByRole('tab', { name: 'Archivos' }).click();
    await page.locator('tbody tr').first().waitFor({ timeout: 15000 });
    const folders = page.locator('tbody tr').filter({ hasText: /Plantillas|Modelos/ });
    await mark(page.locator('tbody tr').filter({ hasText: `Modelos ${stamp}` }).first(), 'La carpeta de plantillas, con otro nombre', '#b54708', 'derecha');
    await mark(page.locator('tbody tr').filter({ hasText: /^\s*Plantillas/ }).first(), 'El servidor la busca por su nombre: al no encontrarla, crea otra', ROJO, 'derecha');
    await shot('sd-01-dos-carpetas-de-plantillas');
    return { carpetas: await folders.allInnerTexts() };
  });

  await step('antiguedad', async () => {
    // Los cobros de la empresa de prueba son del 25 y el 26: al 24, el mayor todavía tenía el saldo entero.
    const day = '2026-12-24';
    const today = await call('GET', '/customer-payments/aging');
    const past = await call('GET', `/customer-payments/aging?asOfDate=${day}`);
    await go(session, '/reports/aging/receivables');
    const field = page.locator('#agingAsOf');
    await field.waitFor({ timeout: 15000 });
    await field.fill('24/12/2026');
    await field.press('Enter');
    await field.press('Tab');
    await page.waitForTimeout(1500);
    await mark(page.locator('.control-tieout').first(), 'Al 24 de diciembre: el mayor, como estaba ese día; las facturas, con el saldo de HOY', ROJO, 'abajo');
    await shot('sd-08-antiguedad-de-un-dia-pasado');
    const brief = (r) => ({ auxiliar: r.totals.total, mayor: r.controlAccountBalance, diferencia: r.controlAccountDifference });
    return { hoy: brief(today), [day]: brief(past) };
  });

  await step('proveedor', async () => {
    await secret('move_funds').catch(async () => secret('MOVE_FUNDS'));
    const supplier = list(await call('GET', '/suppliers'))[0];
    const banks = list(await call('GET', `/suppliers/${supplier.id}/bank-accounts`));
    if (!banks.length)
      await call('POST', `/suppliers/${supplier.id}/bank-accounts`, {
        bankName: 'QA- Banco de prueba', accountHolder: 'QA- Titular', accountType: 'CHECKING', accountNumber: '0000 1234 5678', isDefault: true,
      });
    await go(session, `/contacts/suppliers/${supplier.id}/edit`);
    const card = page.locator('section.form-section').filter({ hasText: 'Donde se le paga' }).first();
    await card.waitFor({ timeout: 15000 });
    await card.scrollIntoViewIfNeeded();
    await mark(card.locator('tbody tr').first(), 'Se guarda cifrada y cambiarla pide la contraseña. Ningún pago la lee', ROJO, 'abajo');
    await shot('sd-02-cuenta-bancaria-del-proveedor');
    let bills = list(await call('GET', '/accounts-payable?limit=50'));
    if (!bills.some((bill) => bill.status === 'APPROVED')) {
      const draft = bills.find((bill) => bill.status === 'DRAFT');
      if (draft) await call('POST', `/accounts-payable/${draft.id}/submit-for-approval`);
      bills = list(await call('GET', '/accounts-payable?limit=50'));
    }
    await go(session, '/accounts-payable/payments/new');
    await page.waitForTimeout(1500);
    const chosen = page.getByRole('button', { name: /22\/12\/2026 · QA-33 Distribuidora/ }).or(page.locator('label, li').filter({ hasText: '22/12/2026 · QA-33 Distribuidora' })).last();
    if (await chosen.count()) await chosen.click();
    await page.waitForTimeout(500);
    await mark(page.locator('section.form-section, .form-card, main form').filter({ hasText: 'Fecha de pago' }).last(), 'Se elige de qué cuenta sale. A qué cuenta del proveedor llega, ni se pregunta ni se enseña', ROJO, 'abajo');
    const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    await shot('sd-02-pago-sin-la-cuenta-del-proveedor');
    return { supplier: supplier.name ?? supplier.companyName, estados: bills.map((bill) => bill.status).join(' '), pago: text.slice(180, 700), nombraLaCuenta: /5678|Banco de prueba/.test(text) };
  });

  await step('terminos', async () => {
    const terms = 'QA- 2 % de descuento si paga en 10 días';
    const invoice = list(await call('GET', '/invoices?limit=50')).find((item) => item.status !== 'DRAFT' && item.type !== 'CREDIT_NOTE');
    const full = await call('GET', `/invoices/${invoice.id}`);
    const customerId = full.customerId ?? full.customer?.id;
    const before = await call('GET', `/customers/${customerId}`);
    await call('PATCH', `/customers/${customerId}`, { paymentTerms: terms });
    await go(session, `/contacts/customers/${customerId}/edit`);
    const field = page.locator('#paymentTerms, [formcontrolname=paymentTerms], app-select[formcontrolname=paymentTerms]').first();
    await field.waitFor({ timeout: 15000 });
    await field.scrollIntoViewIfNeeded();
    await mark(field, 'El texto que la persona acuerda con el cliente', '#b54708', 'arriba');
    await shot('sd-03-terminos-de-pago-del-cliente');
    const html = await call('GET', `/invoices/${invoice.id}/print`);
    const printed = typeof html === 'string' ? html : (html.html ?? JSON.stringify(html));
    const paper = await context.newPage();
    await paper.setViewportSize({ width: 900, height: 1100 });
    await paper.setContent(printed);
    await paper.screenshot({ path: path.join(SHOTS, 'sd-03-factura-sin-los-terminos.png') });
    await paper.close();
    await call('PATCH', `/customers/${customerId}`, { paymentTerms: before.paymentTerms ?? '' }).catch(() => undefined);
    return { factura: full.invoiceNumber, imprimeLosTerminos: printed.includes('descuento si paga') };
  });

  await step('emisor', async () => {
    const profile = await call('GET', '/organizations/profile');
    const invoice = list(await call('GET', '/invoices?limit=50')).find((item) => item.status !== 'DRAFT' && item.type !== 'CREDIT_NOTE');
    const print = async () => {
      const html = await call('GET', `/invoices/${invoice.id}/print`);
      return typeof html === 'string' ? html : (html.html ?? '');
    };
    const papers = [];
    try {
      for (const address of ['Calle QA Uno 11, Santo Domingo', 'Avenida QA Dos 222, Santiago']) {
        await call('PATCH', '/organizations/profile', { address });
        papers.push(await print());
      }
    } finally {
      await call('PATCH', '/organizations/profile', { address: profile.address ?? '' });
    }
    const paper = await context.newPage();
    await paper.setViewportSize({ width: 1640, height: 640 });
    await paper.setContent(`<style>body{margin:0;background:#f4f5f8;font:600 15px system-ui;display:flex;gap:16px;padding:16px}div{flex:1;background:#fff;border:1px solid #d0d5dd;border-radius:8px;overflow:hidden}p{margin:0;padding:10px 14px;border-bottom:1px solid #eaecf0}iframe{width:100%;height:540px;border:0}</style>
      <div><p>Impresa hoy</p><iframe id="a"></iframe></div><div><p>La misma factura, impresa después de mudarse la empresa</p><iframe id="b"></iframe></div>`);
    await paper.evaluate(([a, b]) => { document.querySelector('#a').srcdoc = a; document.querySelector('#b').srcdoc = b; }, papers);
    await paper.waitForTimeout(1200);
    for (const [index, text] of ['Calle QA Uno', 'Avenida QA Dos'].entries()) {
      const frame = paper.frames()[index + 1];
      await frame.getByText(text, { exact: false }).first().evaluate((el) => { el.style.outline = '3px solid #d92d20'; el.style.outlineOffset = '3px'; });
    }
    await paper.screenshot({ path: path.join(SHOTS, 'sd-04-la-misma-factura-con-dos-direcciones.png') });
    await paper.close();
    return { factura: invoice.invoiceNumber, fecha: invoice.issueDate, cambia: papers[0] !== papers[1] };
  });

  await step('rastro', async () => {
    // Cuatro cambios delicados y su vuelta atrás; después, lo que la pantalla de auditoría sabe de ellos.
    const since = new Date().toISOString();
    const made = [];
    const role = list(await call('GET', '/roles'))[0].id;
    const policy = await call('POST', '/workflows/policies', {
      name: 'QA- Facturas grandes', documentType: 'VENDOR_BILL', steps: [{ order: 1, minAmount: 900000000, roleId: role }],
    });
    await call('PATCH', `/workflows/policies/${policy.id}`, { name: 'QA- Facturas muy grandes' });
    await call('DELETE', `/workflows/policies/${policy.id}`);
    made.push('política de aprobación creada, cambiada y borrada');
    const profile = await call('GET', '/organizations/profile');
    await call('PATCH', '/organizations/profile', { address: 'Calle QA Tres 33' });
    await call('PATCH', '/organizations/profile', { address: profile.address ?? '' });
    made.push('dirección de la empresa cambiada dos veces');
    // Un cambio que sí se registra, para que se vea que la pantalla funciona.
    const customer = list(await call('GET', '/customers'))[0];
    await call('PATCH', `/customers/${customer.id}`, { notes: `QA- ${since}` }).catch(() => call('PATCH', `/customers/${customer.id}`, { phone: customer.phone ?? '8095550100' }));
    made.push('un cliente cambiado');
    await go(session, '/overview#settings/audit-trail');
    const rows = page.locator('[role=dialog] tbody tr, .audit-table tbody tr, tbody tr');
    await rows.first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(1000);
    await mark(rows.first(), 'Se cambió un cliente, la dirección de la empresa y quién aprueba qué. Solo consta el cliente', ROJO, 'abajo');
    await shot('sd-09-cambios-que-no-constan');
    const trail = list(await call('GET', '/audit'));
    return { hecho: made, constan: trail.filter((row) => (row.createdAt ?? row.timestamp) >= since).map((row) => `${row.actionType} ${row.entity}`) };
  });

  await step('aprobacion', async () => {
    const me = await call('GET', '/auth/session').catch(() => null);
    const name = 'QA- Autorizar un viaje';
    const roles = list(await call('GET', '/workflow-engine/assignable-roles'));
    let def = list(await call('GET', '/workflow-engine/definitions')).find((item) => item.name === name);
    if (!def) {
      def = await call('POST', '/workflow-engine/definitions', {
        name,
        graph: {
          variables: [
            { name: 'total_de_dias', label: 'Días de viaje', type: 'number', required: true },
            { name: 'costo', label: 'Costo del viaje', type: 'number', required: true },
          ],
          nodes: [
            { id: 's', type: 'start', name: 'Inicio' },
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
      });
    }
    if (def.status !== 'PUBLISHED') await call('POST', `/workflow-engine/definitions/${def.id}/publish`, { acknowledgeWarnings: true });
    await call('POST', `/workflow-engine/definitions/${def.id}/start`, { context: { total_de_dias: 12, costo: 185000 }, subject: { label: 'QA- Viaje a la feria' } });
    await go(session, '/approvals');
    await page.waitForTimeout(2000);
    const row = page.locator('tr, li, article').filter({ hasText: 'Viaje a la feria' }).first();
    await mark(row, 'El viaje cuesta 185,000. Quien aprueba ve 12.00: son los días, porque su nombre contiene «total»', ROJO, 'abajo');
    await shot('sd-05-importe-elegido-por-el-nombre');
    return { me: !!me };
  });

  await step('empleado', async () => {
    await secret('view_payroll_data');
    const employee = list(await call('GET', '/hcm/employees')).find((item) => /QA/.test(item.firstName));
    await go(session, `/hcm/employees/${employee.id}/edit`);
    const field = page.locator('[formcontrolname=bankAccountNumber]');
    await field.waitFor({ timeout: 15000 });
    const ask = page.locator('[role=dialog] input[type=password]');
    if (await ask.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await ask.fill(process.env.QA_PASSWORD);
      await page.getByRole('button', { name: 'Autorizar' }).click();
      await ask.waitFor({ state: 'detached', timeout: 8000 });
    }
    await field.scrollIntoViewIfNeeded();
    await mark(field.locator('xpath=ancestor::section[1]'), 'Cifrada, oculta y con contraseña para cambiarla. El pago de la nómina no la lee', ROJO, 'arriba');
    await shot('sd-02-cuenta-bancaria-del-empleado');
    return employee.firstName;
  });

  await step('permisos', async () => {
    await go(session, '/overview#settings/roles');
    await page.getByRole('button', { name: 'Crear nuevo rol' }).click();
    const group = page.locator('fieldset, .permission-group, section').filter({ hasText: 'Facturas de compra' }).last();
    await group.waitFor({ timeout: 10000 });
    await group.scrollIntoViewIfNeeded();
    await mark(group, 'Cuatro permisos que ninguna ruta pide: marcarlos o quitarlos no cambia nada', ROJO, 'arriba');
    await shot('sd-06-permisos-que-nadie-pide');
    const reader = company.people.find((person) => person.email.startsWith('qa-lectordocs')).email;
    await secret('manage_roles');
    const roles = list(await call('GET', '/roles'));
    const name = 'QA- Solo facturas de compra';
    const role =
      roles.find((item) => item.name === name) ??
      (await call('POST', '/roles', { name, permissions: ['bills:view', 'bills:create', 'bills:edit', 'bills:approve', 'reports:view_sales'] }));
    const member = list(await call('GET', '/users?pageSize=50')).find((user) => user.email === reader);
    const before = (member.roles ?? []).map((item) => item.id);
    await secret('manage_users');
    await call('PATCH', `/users/${member.id}`, { roleId: role.id });
    const said = {};
    try {
      const other = await openAs(browser, reader, { deviceScaleFactor: 2, password: process.env.QA_PASSWORD_2, own: true });
      const theirs = other.page.context();
      for (const url of ['/accounts-payable', '/reports/profitability/by-product?from=2026-01-01&to=2026-12-31']) {
        said[url] = await call(theirs, 'GET', url).then(() => 'responde', (error) => error.message.slice(0, 90));
      }
      await go(other, '/reports/profitability-by-product');
      await other.page.waitForTimeout(1500);
      await other.page.screenshot({ path: path.join(SHOTS, 'sd-06-permiso-que-abre-una-puerta-cerrada.png') });
      await theirs.close();
    } finally {
      await call('PATCH', `/users/${member.id}`, { roleId: before[0] });
    }
    return { before, said };
  });

  await step('ayuda', async () => {
    await go(session, '/overview');
    await page.keyboard.press('F1');
    await page.waitForTimeout(700);
    await mark(page.locator('.toast-item').first(), 'Ayuda (F1), «Informar de un problema» y dos sugerencias más del menú de la cuenta', '#b54708', 'arriba');
    await shot('sd-07-ayuda', page, { toasts: true });
    return (await page.locator('body').innerText()).match(/.*(próximamente|pronto|desarrollo).*/i)?.[0] ?? null;
  });
});
