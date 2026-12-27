/**
 * Capturas en vivo de las contradicciones entre dos copias de un mismo hecho. Navegador real y datos QA-.
 *   AUDITORIA_DIR=… QA_PASSWORD=… node capturas.js [nomina contrasena carrera cuentas cobro caja vencida]
 *
 * `nomina` crea un empleado y una nómina QA- y los deja: una nómina calculada es un documento de la empresa de prueba.
 * `cobro` registra un cobro QA- de 100 con cheque y lo deja, por lo mismo.
 * `caja` abre un turno QA-, vende dos unidades en caja y las deja, por lo mismo.
 * `vencida` emite una factura QA- que venció hace una semana, cobra una parte y las deja, por lo mismo.
 */
const { chromium } = require('playwright');
const path = require('path');
const { readFileSync } = require('fs');
const { randomUUID } = require('crypto');

const VISUAL = path.join(__dirname, '../../2026-12-21-auditoria-responsabilidades-modulos/herramientas/visual');
const { openAs } = require(path.join(VISUAL, 'sesion'));
const { go, mark } = require(path.join(VISUAL, 'marcas'));
const { company, SHOTS } = require(path.join(VISUAL, 'comun'));

const OWNER = company.people.find((person) => person.email.startsWith('qa-docs33')).email;
const API = process.env.QA_API || 'http://localhost:3000/api/v1';
const only = process.argv.slice(2);
const list = (json) => (Array.isArray(json) ? json : (json?.items ?? json?.data ?? json?.rows ?? []));

async function step(name, work) {
  if (only.length && !only.includes(name)) return;
  try {
    console.log(name, JSON.stringify(await work(), null, 1));
  } catch (error) {
    console.log(name, 'FALLÓ', String(error.message).split('\n').slice(0, 4).join(' ').slice(0, 600));
    process.exitCode = 1;
  }
}

async function call(context, method, url, data) {
  const token = (await context.cookies()).find((cookie) => /XSRF-TOKEN$/.test(cookie.name))?.value ?? '';
  const response = await context.request.fetch(API + url, {
    method,
    data,
    headers: { 'x-xsrf-token': token, origin: 'http://localhost:4200', 'idempotency-key': randomUUID() },
  });
  const json = await response.json().catch(() => null);
  if (response.status() >= 300) throw new Error(`${method} ${url} → ${response.status()} ${JSON.stringify(json).slice(0, 400)}`);
  return json;
}

/** Una cédula inventada con su dígito verificador: serie 999, que no se asigna. */
function syntheticCedula(stamp) {
  const body = `9990${stamp}`;
  const sum = [...body].reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/**
 * Sin RNC no se emite. Este es inventado: la serie 999 no se asigna. `probe-cleanup.ts` se lo quita a las
 * empresas de prueba entre una pasada y otra.
 */
async function ensureTaxId(context) {
  const profile = await call(context, 'GET', '/organizations/profile');
  if (!profile.taxId) await call(context, 'PATCH', '/organizations/profile', { taxId: '999999992' });
}

const shot = async (page, name) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

(async () => {
  const browser = await chromium.launch();
  const session = await openAs(browser, OWNER, { deviceScaleFactor: 2 });
  const context = session.context ?? session.page.context();

  await step('nomina', async () => {
    let run = list(await call(context, 'GET', '/payroll/runs')).find((item) => item.status !== 'CANCELLED' && Number(item.totalGross) > 0);
    if (!run) {
      const stamp = Date.now().toString().slice(-6);
      await call(context, 'POST', '/auth/step-up', { scope: 'manage_compensation', password: process.env.QA_PASSWORD });
      await call(context, 'POST', '/hcm/employees', {
        firstName: 'QA Ana',
        lastName: `Prueba ${stamp}`,
        email: `qa-nomina-${stamp}@example.test`,
        identityDocument: syntheticCedula(stamp),
        identityDocumentType: 'CEDULA',
        jobTitle: 'Analista QA',
        hireDate: '2026-01-05',
        initialCompensation: { baseSalary: 65000, effectiveFrom: '2026-01-05' },
      });
      const created = await call(context, 'POST', '/payroll/runs', { name: 'QA- Nómina de noviembre', periodYear: 2026, periodMonth: 11 });
      run = await call(context, 'POST', `/payroll/runs/${created.id}/calculate`);
    }
    await go(session, `/payroll/runs/${run.id}`);
    const { page } = session;
    await page.locator('.numeric.strong').first().waitFor({ timeout: 15000 }).catch(async (error) => {
      await shot(page, 'fuv-error');
      throw new Error(`${run.status} ${page.url()} ${error.message}`);
    });
    await page.locator('tbody tr').filter({ hasText: 'QA Ana' }).first().locator('.text-button').first().click();
    await page.locator('.lines-table').first().waitFor({ timeout: 8000 });
    const lines = await page.locator('.lines-table tr').allInnerTexts();
    await mark(page.locator('.lines-table'), 'El servidor manda EMPLOYEE_DEDUCTION; el cliente solo conoce DEDUCTION: sale la clave en vez del nombre', '#d92d20', 'abajo');
    await shot(page, 'fuv-nomina-deduccion-sin-nombre');
    return lines;
  });

  await step('contrasena', async () => {
    const { page } = session;
    await go(session, '/overview#settings/account-security');
    const field = page.locator('#newpassword');
    await field.waitFor({ timeout: 15000 });
    await page.locator('#currentpassword').fill('una-cualquiera');
    // Un guion bajo: símbolo para el medidor, letra para la regla (\\W no lo incluye).
    await field.fill('Contrasena_larga');
    await page.locator('#confirmpassword').fill('Contrasena_larga');
    const form = page.locator('form.password-form');
    await form.scrollIntoViewIfNeeded();
    const requirements = (await form.locator('app-password-strength').innerText()).replace(/\s+/g, ' ');
    const send = form.locator('button[type=submit]');
    await send.click();
    await page.waitForTimeout(700);
    const invalid = await field.evaluate((input) => input.classList.contains('ng-invalid'));
    const said = (await form.innerText()).replace(/\s+/g, ' ');
    if (invalid) {
      await mark(form.locator('app-password-strength'), 'El medidor: «Fuerte», todo cumplido. El validador, con la regla del servidor, no la deja pasar', '#d92d20', 'abajo');
      await shot(page, 'fuv-contrasena-medidor-y-regla');
    } else {
      await mark(form.locator('app-password-strength'), 'La misma contraseña: el medidor y el formulario dicen lo mismo, porque leen la misma lista', '#067647', 'abajo');
      await shot(page, 'fuv-contrasena-corregida');
    }
    return { requirements, invalid, said };
  });

  // La respuesta vieja llega después de la nueva: gana la vieja, bajo el filtro nuevo.
  await step('carrera', async () => {
    const { page } = session;
    let slow = true;
    await page.route(/\/api\/v1\/invoices\?/, async (route) => {
      if (slow && /status=Paid/.test(route.request().url())) {
        slow = false;
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
      await route.continue().catch(() => undefined);
    });
    await go(session, '/invoices');
    const filter = page.locator('#estado');
    await filter.waitFor({ timeout: 15000 });
    const rows = () => page.locator('table tbody tr').count();
    await page.waitForTimeout(1200);
    const before = await rows();
    await filter.selectOption('Paid');
    await page.waitForTimeout(200);
    await filter.selectOption('All');
    await page.waitForTimeout(1200);
    const answered = await rows();
    await page.waitForTimeout(2500);
    const after = await rows();
    const said = (await page.locator('main, [role=main]').last().innerText()).replace(/\s+/g, ' ').slice(0, 400);
    await mark(filter, 'El filtro dice «Todos», y hay una factura: la lista enseña la respuesta de «Cobrada», que llegó tarde', '#d92d20', 'abajo');
    await shot(page, 'fuv-carrera-respuesta-vieja');
    await page.unroute(/\/api\/v1\/invoices\?/);
    return { filter: await filter.inputValue(), before, answered, after, said };
  });

  // El campo pide N cuentas y descarta después las que no se pueden usar: las que faltan no se dicen.
  await step('cuentas', async () => {
    const { page } = session;
    // Las mismas reglas del campo, leídas de su archivo: `chargeableExpenseAccounts`.
    const source = readFileSync(path.join(__dirname, '../../../../apps/core/client-web/src/app/core/services/account-selection.ts'), 'utf8');
    const control = new Set(source.match(/CONTROL_ACCOUNT_ROLES[^[]*\[([\s\S]*?)\]\)/)[1].match(/'[A-Z_]+'/g).map((word) => word.slice(1, -1)));
    const usable = (account) =>
      account.isPostable && !account.isBlockedForPosting && account.isActive && !control.has(account.systemRole ?? '') && ['EXPENSE', 'ASSET'].includes(account.type);
    const all = list(await call(context, 'GET', '/chart-of-accounts')).filter(usable);
    const asked = {};
    for (const limit of [10, 20, 50]) asked[limit] = list(await call(context, 'GET', `/chart-of-accounts?limit=${limit}`)).filter(usable).length;
    await go(session, '/accounts-payable/new');
    const field = page.locator('vx-select[formcontrolname=expenseAccountId]').first();
    await field.scrollIntoViewIfNeeded({ timeout: 15000 });
    await field.locator('input, button').first().click();
    await page.waitForTimeout(1500);
    // La lista solo dibuja lo que se ve: se recorre entera para contarla.
    const seen = new Set();
    for (let turn = 0; turn < 12; turn++) {
      for (const text of await page.locator('[role=option]').allInnerTexts()) seen.add(text.trim());
      await page.locator('cdk-virtual-scroll-viewport').last().evaluate((box) => box.scrollBy(0, 120));
      await page.waitForTimeout(120);
    }
    await page.locator('cdk-virtual-scroll-viewport').last().evaluate((box) => box.scrollTo(0, 0));
    const missing = all.filter((account) => ![...seen].some((text) => text.startsWith(`${account.code} `))).map((account) => account.code);
    await mark(field, `El plan tiene ${all.length} cuentas que sirven aquí; el campo ofrece ${seen.size} y no dice que falten`, '#d92d20', 'arriba');
    await shot(page, 'fuv-cuentas-que-faltan');
    return { usable: all.length, asked, shown: seen.size, missing };
  });

  // El cobro ofrece las mismas formas de pago que la factura, y queda escrito con sus palabras.
  await step('cobro', async () => {
    const { page } = session;
    const offered = async (url) => {
      await go(session, url);
      const select = page.locator('vx-payment-method select');
      // En la factura está en una pestaña que no es la primera: se lee sin abrirla.
      await select.waitFor({ state: 'attached', timeout: 15000 });
      return (await select.locator('option').allTextContents()).map((text) => text.trim());
    };
    const invoice = await offered('/invoices/new');
    const receipt = await offered('/customer-receipts/new');
    const pick = async (field, text) => {
      const box = page.locator(`vx-select[formcontrolname=${field}]`);
      await box.locator('input, button').first().click();
      await page.locator('[role=option]', { hasText: text }).first().click();
    };
    await pick('customerId', 'QA-33 Colmado');
    await pick('bankAccountId', 'Caja general');
    await page.locator('[formcontrolname=amountReceived]').fill('100');
    const select = page.locator('vx-payment-method select');
    await select.selectOption({ label: 'Cheque' });
    await mark(select, 'Las mismas palabras que la factura y que el maestro de formas de pago', '#027a48', 'abajo');
    await shot(page, 'fuv-cobro-con-cheque');
    const [answer] = await Promise.all([
      page.waitForResponse((response) => /\/customer-payments$/.test(response.url()) && response.request().method() === 'POST'),
      page.locator('button[type=submit]').first().click(),
    ]);
    const saved = await answer.json();
    return { invoice, receipt, status: answer.status(), receiptNumber: saved.receiptNumber, paymentMethod: saved.paymentMethod, paymentMethodCode: saved.paymentMethodCode };
  });

  // La portada, el informe de rentabilidad y la hoja de cálculo dicen lo mismo, con lo que vende la caja dentro.
  await step('caja', async () => {
    const { page, context } = session;
    const terminalId = 'QA-CAJA-1';
    await ensureTaxId(context);
    const summary = async () => (await call(context, 'GET', '/dashboard/summary')).salesToday;
    const before = await summary();
    const open = await call(context, 'GET', `/pos/shifts/active?terminalId=${terminalId}`).catch(() => null);
    if (!open?.id) await call(context, 'POST', '/pos/shifts', { terminalId, openingBalance: 0 });
    const [item] = list(await call(context, 'GET', `/pos/catalog?terminalId=${terminalId}`));
    const rate = Number(item.taxRate);
    const subtotal = Math.round(Number(item.price) * 200) / 100;
    const tax = Math.round(subtotal * rate * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;
    const sale = await call(context, 'POST', '/pos/sales', {
      terminalId,
      items: [{ productId: item.id, productName: item.name, price: Number(item.price), quantity: 2, taxRate: rate }],
      subtotal,
      tax,
      total,
      payments: [{ method: 'cash', amount: total }],
    });
    const after = await summary();
    await go(session, '/dashboard');
    await page.waitForTimeout(1500);
    await shot(page, 'fuv-portada-con-caja');
    await go(session, '/reports/profitability-by-customer');
    await page.locator('table.data-table tbody tr').first().waitFor({ timeout: 15000 });
    await shot(page, 'fuv-rentabilidad-con-caja');
    const rows = (await page.locator('table.data-table tbody tr').allInnerTexts()).map((row) => row.replace(/\s+/g, ' '));
    return { before, sale: { fiscalNumber: sale.fiscalNumber, total: sale.total }, after, rows };
  });

  // Vencida y cobrada en parte: la lista solo marcaba la que nadie había empezado a pagar.
  await step('vencida', async () => {
    const { page, context } = session;
    await ensureTaxId(context);
    const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const [customer] = list(await call(context, 'GET', '/customers')).filter((one) => one.companyName.startsWith('QA-33 Colmado'));
    const [account] = list(await call(context, 'GET', '/treasury/bank-accounts')).filter((one) => one.name === 'Caja general');
    let [invoice] = list(await call(context, 'GET', '/invoices?limit=50')).filter((one) => one.status === 'Partially Paid' && one.dueDate.slice(0, 10) < daysAgo(1));
    if (!invoice) {
      invoice = await call(context, 'POST', '/invoices', {
        customerId: customer.id,
        issueDate: daysAgo(14),
        dueDate: daysAgo(7),
        issue: true,
        lineItems: [{ description: 'QA-33 Asesoría de noviembre', quantity: 1, unitPrice: 500, taxRate: 0.18, isService: true }],
      });
      await call(context, 'POST', '/customer-payments', {
        customerId: customer.id,
        bankAccountId: account.id,
        paymentDate: daysAgo(2),
        amountReceived: 200,
        paymentMethodCode: '01',
        lines: [{ invoiceId: invoice.id, amount: 200 }],
      });
    }
    await go(session, '/invoices');
    const row = page.locator('table tbody tr', { hasText: invoice.invoiceNumber });
    await row.waitFor({ timeout: 15000 });
    await mark(row.locator('vx-due-date'), 'Vencida, aunque esté cobrada en parte: en rojo, con icono y dicho en palabras', '#027a48', 'abajo');
    await shot(page, 'fuv-factura-vencida-en-parte');
    return { invoice: invoice.invoiceNumber, said: (await row.innerText()).replace(/\s+/g, ' '), summary: await call(context, 'GET', '/dashboard/summary') };
  });

  await browser.close();
})();
