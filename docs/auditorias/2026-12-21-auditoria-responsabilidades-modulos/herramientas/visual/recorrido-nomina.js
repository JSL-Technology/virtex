/** Recorrido de la nómina, solo con los botones de cada pantalla: empleado, corrida, cálculo, aprobación y pago. QA-CONTA33. QA_PASSWORD=… node recorrido-nomina.js <1|2> */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const { go, button } = require('./marcas');
const API = 'http://localhost:3000/api/v1';
const OUT = require('./comun').RECORRIDOS;
const E = require('./comun').empresas.Conta33;
const correo = ['3', '4'].includes(process.argv[2]) ? E.auxiliar : E.owner;
const CLAVE = ['3', '4'].includes(process.argv[2])
  ? process.env.QA_PASSWORD_2
  : process.env.QA_PASSWORD;
const corto = (u) =>
  u.replace(/.*\/e\/[^/]+/, '').replace(/[0-9a-f-]{36}/g, ':id');
const parte = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const s = await openAs(b, correo, {
    password: CLAVE,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const p = s.page;
  p.setDefaultTimeout(8000);
  const api = [];
  const pasos = [];
  p.on('response', async (r) => {
    if (
      r.url().startsWith(API) &&
      r.request().method() !== 'GET' &&
      !/me\/workspace/.test(r.url())
    )
      api.push(
        `${r.status()} ${r.request().method()} ${corto(r.url().replace(API, ''))}`,
      );
  });
  const dlg = () =>
    p
      .locator('[role="dialog"], [role="alertdialog"]')
      .filter({ visible: true })
      .first();
  const paso = async (nombre, fn) => {
    api.length = 0;
    let nota = '';
    try {
      nota = (await fn()) ?? '';
    } catch (e) {
      nota = `FALLÓ: ${String(e.message).split('\n')[0].slice(0, 200)}`;
    }
    await p.waitForTimeout(900);
    const bot = [
      ...new Set(
        (
          await p
            .locator('.dv-content-container button, .dv-content-container a')
            .filter({ visible: true })
            .allInnerTexts()
        )
          .map((t) => t.replace(/\s+/g, ' ').trim())
          .filter((t) => t && t.length < 40),
      ),
    ];
    const av = (await p.locator('app-toast').allInnerTexts()).map((t) =>
      t.replace(/\s+/g, ' ').trim(),
    );
    pasos.push({
      n: pasos.length + 1,
      nombre,
      url: corto(p.url()),
      api: [...api],
      avisos: av,
      nota,
    });
    console.log(
      `${pasos.length}. ${nombre} → ${corto(p.url())} | API ${JSON.stringify(api)} | avisos ${JSON.stringify(av)} | ${nota} | botones ${JSON.stringify(bot.slice(0, 14))}`,
    );
    await p.screenshot({
      path: path.join(OUT, `nom${parte}-${pasos.length}.png`),
    });
  };
  const dialogos = async () => {
    const vistos = [];
    for (let i = 0; i < 3; i++) {
      await p.waitForTimeout(700);
      if (!(await dlg().count())) break;
      const t = (await dlg().innerText()).replace(/\s+/g, ' ').slice(0, 260);
      vistos.push(t);
      const clave = dlg().locator('input[type="password"]');
      if (await clave.count()) await clave.first().fill(CLAVE);
      await dlg().locator('button').filter({ visible: true }).last().click();
      await p.waitForTimeout(1300);
    }
    return vistos.join(' ‖ ');
  };
  if (parte === '1') {
    await paso('Nuevo empleado', async () => {
      await go(s, '/hcm/employees/new');
      for (const [c, v] of [
        ['firstName', 'QA- Ana'],
        ['lastName', 'Prueba'],
        ['email', 'qa-ana33@example.test'],
        ['jobTitle', 'Auxiliar'],
        ['hireDate', '2026-01-05'],
      ]) {
        const x = p
          .locator(`[formcontrolname="${c}"]`)
          .filter({ visible: true })
          .first();
        if (c === 'hireDate') {
          const i =
            (await x.evaluate((e) => e.tagName)) === 'INPUT'
              ? x
              : x.locator('input').first();
          await i.fill('05/01/2026').catch(() => i.fill(v));
          await i.press('Tab');
        } else await x.fill(v);
      }
      const tipos = await p
        .locator('select[formcontrolname="identityDocumentType"] option')
        .allInnerTexts();
      await p.locator('#initialSalary').fill('45000');
      return `documentos: ${tipos.join(', ')}`;
    });
    await paso('Pasaporte y guardar', async () => {
      const sel = p.locator('select[formcontrolname="identityDocumentType"]');
      const op = await sel
        .locator('option')
        .evaluateAll((o) => o.map((x) => [x.value, x.textContent.trim()]));
      const pas = op.find(([v, t]) => /PASS|PASAP/i.test(v + t));
      if (pas) await sel.selectOption(pas[0]);
      await p.locator('#employee-document').fill('QA1234567');
      await p
        .locator('button')
        .filter({ hasText: /^\s*(Guardar|Crear)/ })
        .filter({ visible: true })
        .last()
        .click();
      await p.waitForTimeout(1200);
      const d = await dialogos();
      const err = (
        await p
          .locator('.field-error, .field__error, [role="alert"], .error-text')
          .filter({ visible: true })
          .allInnerTexts()
      )
        .join(' / ')
        .slice(0, 300);
      return `${d} | errores: ${err}`;
    });
  }
  if (parte === '2') {
    await paso('Nueva nómina', async () => {
      await go(s, '/payroll/runs');
      await button(p, 'Nueva nómina').first().click();
      await p.waitForTimeout(400);
      await p.locator('.inline-row button.primary-button').first().click();
      await p.waitForTimeout(1500);
    });
    await paso('Abrir la corrida', async () => {
      if (!/runs\/[0-9a-f-]{36}/.test(p.url())) {
        await p
          .locator('table a, table tbody tr')
          .filter({ visible: true })
          .first()
          .click();
        await p.waitForTimeout(1200);
      }
    });
    await paso('Calcular', async () => {
      await p
        .locator('button')
        .filter({ hasText: /^\s*Calcular/ })
        .filter({ visible: true })
        .first()
        .click();
      await p.waitForTimeout(1500);
      return dialogos();
    });
    await paso('Aprobar', async () => {
      await p
        .locator('button')
        .filter({ hasText: /^\s*Aprobar/ })
        .filter({ visible: true })
        .first()
        .click();
      return dialogos();
    });
    await paso('Pagar: elegir la cuenta', async () => {
      await p
        .locator('button')
        .filter({ hasText: /^\s*(Pagar|Marcar como pagada)/ })
        .filter({ visible: true })
        .first()
        .click();
      await p.waitForTimeout(900);
      return (
        await p
          .locator('.pay-panel')
          .innerText()
          .catch(() => '')
      )
        .replace(/\s+/g, ' ')
        .slice(0, 300);
    });
    await paso('Pagar: confirmar', async () => {
      await p.locator('.pay-panel button.primary-button').click();
      return dialogos();
    });
    await paso('Estado final', async () => {
      await p.waitForTimeout(800);
      return (await p.locator('.dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 500);
    });
  }
  if (parte === '3' || parte === '4') {
    await paso('Otra persona abre la corrida', async () => {
      await go(s, '/payroll/runs');
      await p
        .locator('table tbody tr')
        .filter({ visible: true })
        .first()
        .click();
      await p.waitForTimeout(2500);
      return dialogos();
    });
    if (parte === '3')
      await paso('Aprobar', async () => {
        await p
          .locator('button')
          .filter({ hasText: /^\s*Aprobar/ })
          .filter({ visible: true })
          .first()
          .click();
        return dialogos();
      });
    await paso('Pagar: elegir la cuenta', async () => {
      await p
        .locator('button')
        .filter({ hasText: /^\s*(Pagar|Marcar como pagada)/ })
        .filter({ visible: true })
        .first()
        .click();
      await p.waitForTimeout(1500);
      return (
        await p
          .locator('.pay-panel')
          .innerText()
          .catch(() => 'sin panel')
      )
        .replace(/\s+/g, ' ')
        .slice(0, 300);
    });
    await paso('Pagar: confirmar', async () => {
      await p.locator('.pay-panel button.primary-button').click();
      return dialogos();
    });
    await paso('Estado final', async () =>
      (await p.locator('.dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 500),
    );
  }
  fs.writeFileSync(
    path.join(OUT, `nomina-${parte}.json`),
    JSON.stringify(pasos, null, 1),
  );
  await s.save();
  await b.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).slice(0, 300));
  process.exit(1);
});
