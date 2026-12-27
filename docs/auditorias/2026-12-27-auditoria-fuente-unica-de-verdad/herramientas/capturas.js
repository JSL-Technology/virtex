/**
 * Capturas en vivo de las contradicciones entre dos copias de un mismo hecho. Navegador real y datos QA-.
 *   AUDITORIA_DIR=… QA_PASSWORD=… node capturas.js [nomina contrasena]
 *
 * `nomina` crea un empleado y una nómina QA- y los deja: una nómina calculada es un documento de la empresa de prueba.
 */
const { chromium } = require('playwright');
const path = require('path');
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
    await mark(form.locator('app-password-strength'), 'El medidor: «Fuerte», todo cumplido. El validador, con la regla del servidor, no la deja pasar', '#d92d20', 'abajo');
    await shot(page, 'fuv-contrasena-medidor-y-regla');
    return { requirements, invalid, said };
  });

  await browser.close();
})();
