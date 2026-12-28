/** Recorrido de compras, solo con los botones de cada pantalla. QA-DOCS33, datos QA-. QA_PASSWORD=… node recorrido-compras.js */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const {
  go,
  button,
  action,
  mark,
  clear,
  RED,
  GREEN,
  AMBER,
} = require('./marcas');
const V = require('./comun').DIR;
const OUT = path.join(V, 'recorridos');
fs.mkdirSync(OUT, { recursive: true });
const company = require('./comun').company;
const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const API = 'http://localhost:3000/api/v1';
const corto = (u) =>
  u.replace(/.*\/e\/[^/]+/, '').replace(/[0-9a-f-]{36}/g, ':id');
(async () => {
  const browser = await chromium.launch();
  const own = await openAs(browser, OWNER, {
    password: process.env.QA_PASSWORD,
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const com = await openAs(browser, 'qa-compras33-visual@example.test', {
    password: 'QaMiembro!2026',
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const pasos = [];
  for (const s of [own, com]) {
    s.api = [];
    s.page.on('response', (r) => {
      if (
        r.url().startsWith(API) &&
        r.request().method() !== 'GET' &&
        !/me\/workspace/.test(r.url())
      )
        s.api.push(
          `${r.status()} ${r.request().method()} ${corto(r.url().replace(API, ''))}`,
        );
    });
  }
  const paso = async (s, quien, nombre, fn) => {
    s.api.length = 0;
    let nota = '';
    try {
      nota = (await fn(s.page)) ?? '';
    } catch (e) {
      nota = `FALLÓ: ${String(e.message).split('\n')[0].slice(0, 200)}`;
    }
    await s.page.waitForTimeout(900);
    const avisos = (await s.page.locator('app-toast').allInnerTexts()).map(
      (t) => t.replace(/\s+/g, ' ').trim(),
    );
    const dialogos = await s.page
      .locator('[role="dialog"],[role="alertdialog"]')
      .filter({ visible: true })
      .count();
    const botones = (
      await s.page
        .locator(
          '.doc-actions button, .doc-actions a, .draft-shell__actions button, header button',
        )
        .filter({ visible: true })
        .allInnerTexts()
    )
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .filter((t) => t && t.length < 45);
    pasos.push({
      n: pasos.length + 1,
      quien,
      nombre,
      url: corto(s.page.url()),
      api: [...s.api],
      avisos,
      dialogos,
      nota,
    });
    console.log(
      `${pasos.length}. [${quien}] ${nombre} → ${corto(s.page.url())} | API ${JSON.stringify(s.api)} | avisos ${JSON.stringify(avisos)} | diálogos ${dialogos} | ${nota} | botones ${JSON.stringify([...new Set(botones)].slice(-8))}`,
    );
    await s.page.screenshot({
      path: path.join(
        OUT,
        `c${process.argv[2]}-${String(pasos.length).padStart(2, '0')}.png`,
      ),
    });
  };
  const elegir = async (p, id, busca) => {
    const c = p.locator(`#${id}`).filter({ visible: true }).last();
    await c.click();
    await c.fill(busca).catch(async () => {
      await p.keyboard.type(busca);
    });
    const o = p
      .locator('[role="option"]')
      .filter({ hasText: busca })
      .filter({ visible: true })
      .first();
    await o.waitFor({ timeout: 9000 });
    await o.click();
  };
  module.exports = {};
  const ESTADO = path.join(OUT, 'compras-estado.json');
  const st = fs.existsSync(ESTADO)
    ? JSON.parse(fs.readFileSync(ESTADO, 'utf8'))
    : {};
  const guarda = () => fs.writeFileSync(ESTADO, JSON.stringify(st, null, 1));
  const idDe = (u) => (u.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []).pop();
  const parte = process.argv[2];
  if (parte === '1') {
    await paso(com, 'compras', 'Abrir «Nueva requisición»', async () => {
      await go(com, '/purchasing/requisitions/new');
    });
    await paso(
      com,
      'compras',
      'Elegir producto y cantidad, y guardar',
      async (p) => {
        const b = p
          .locator('table input[role="combobox"], table vx-select input')
          .filter({ visible: true })
          .first();
        await b.click();
        await b.fill('Café');
        const o = p
          .locator('[role="option"]')
          .filter({ hasText: 'Café' })
          .filter({ visible: true })
          .first();
        await o.waitFor({ timeout: 9000 });
        await o.click();
        await p
          .locator('input[formcontrolname="quantity"]')
          .filter({ visible: true })
          .first()
          .fill('4');
        await p
          .locator('input[formcontrolname="estimatedUnitPrice"]')
          .filter({ visible: true })
          .first()
          .fill('200');
        await button(p, 'Guardar').first().click();
        await p.waitForTimeout(1500);
        st.req = idDe(p.url());
      },
    );
    await paso(com, 'compras', 'Enviar a aprobación', async (p) => {
      await button(p, 'Enviar a aprobación').first().click();
    });
    await paso(
      com,
      'compras',
      'Aprobar su propia requisición (el botón está)',
      async (p) => {
        const b = button(p, 'Aprobar');
        const n = await b.count();
        if (n) await b.first().click();
        return `botón «Aprobar» a la vista: ${n > 0}`;
      },
    );
    guarda();
  }
  if (parte === '2') {
    await paso(own, 'propietario', 'Abrir Aprobaciones', async (p) => {
      await go(own, '/approvals');
      return (await p.locator('main, .dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 420);
    });
    await paso(own, 'propietario', 'Aprobar en la bandeja', async (p) => {
      await button(p, 'Aprobar').first().click();
    });
    await paso(com, 'compras', 'Volver a la requisición', async () => {
      await go(com, `/purchasing/requisitions/${st.req}/edit`);
    });
    await paso(com, 'compras', 'Convertir en orden de compra', async (p) => {
      await elegir(p, 'convertSupplier', 'QA-33');
      await button(p, 'Convertir en orden de compra').first().click();
      await p.waitForTimeout(1800);
      st.ord = idDe(p.url());
    });
    await paso(com, 'compras', 'Enviar la orden a aprobación', async (p) => {
      await button(p, 'Enviar a aprobación').first().click();
    });
    guarda();
  }
  if (parte === '3') {
    await paso(
      own,
      'propietario',
      'Abrir la orden desde Aprobaciones',
      async (p) => {
        await go(own, '/approvals');
        const fila = p
          .locator('a, button')
          .filter({ hasText: /OC-|PO-|Orden/ })
          .filter({ visible: true });
        return JSON.stringify((await fila.allInnerTexts()).slice(-6));
      },
    );
    await paso(
      own,
      'propietario',
      'Aprobar la orden en la bandeja',
      async (p) => {
        await button(p, 'Aprobar').first().click();
      },
    );
    await paso(com, 'compras', 'Volver a la orden', async () => {
      await go(com, `/purchasing/orders/${st.ord}/edit`);
    });
    await paso(
      com,
      'compras',
      'Marcar como enviada al proveedor',
      async (p) => {
        await button(p, 'Marcar como enviada al proveedor').first().click();
      },
    );
    await paso(com, 'compras', 'Registrar recepción', async (p) => {
      await action(p, 'Registrar recepción').first().click();
      await p.waitForTimeout(1500);
      return (await p.locator('main, .dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 300);
    });
    guarda();
  }
  if (parte === '4') {
    await paso(
      com,
      'compras',
      'Abrir la recepción desde la orden',
      async (p) => {
        await go(com, `/purchasing/receipts/new?orderId=${st.ord}`);
        await p.waitForTimeout(900);
        return (
          'almacenes ofrecidos: ' +
          JSON.stringify(
            await p.locator('#receipt-warehouse option').allInnerTexts(),
          )
        );
      },
    );
    await paso(com, 'compras', 'Registrar la recepción', async (p) => {
      await button(p, 'Registrar recepción').last().click();
      await p.waitForTimeout(2000);
    });
    await paso(com, 'compras', 'Volver a la orden', async () => {
      await go(com, `/purchasing/orders/${st.ord}/edit`);
    });
    await paso(
      com,
      'compras',
      'Crear factura de proveedor (Compras)',
      async (p) => {
        const b = button(p, 'Crear factura de proveedor');
        const n = await b.count();
        if (n) await b.first().click();
        await p.waitForTimeout(1500);
        return `botón: ${n > 0}`;
      },
    );
    await paso(own, 'propietario', 'Abrir la orden', async () => {
      await go(own, `/purchasing/orders/${st.ord}/edit`);
    });
    await paso(own, 'propietario', 'Crear factura de proveedor', async (p) => {
      await button(p, 'Crear factura de proveedor').first().click();
      await p.waitForTimeout(1800);
      return (await p.locator('main, .dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 200);
    });
    guarda();
  }
  if (parte === '5') {
    await paso(
      own,
      'propietario',
      'Abrir la orden y crear la factura',
      async (p) => {
        await go(own, `/purchasing/orders/${st.ord}/edit`);
        await button(p, 'Crear factura de proveedor').first().click();
        await p.waitForTimeout(1800);
      },
    );
    await paso(
      own,
      'propietario',
      'Guardar la factura con lo que trae',
      async (p) => {
        await button(p, 'Guardar factura')
          .last()
          .click()
          .catch(() => action(p, 'Guardar.*').last().click());
        await p.waitForTimeout(2000);
        st.bill = idDe(p.url());
        return (
          await p
            .locator('.draft-shell__problems, [role="alert"]')
            .allInnerTexts()
        )
          .join(' ')
          .replace(/\s+/g, ' ')
          .slice(0, 300);
      },
    );
    guarda();
  }
  if (parte === '6') {
    await paso(own, 'propietario', 'Abrir la factura', async () => {
      await go(own, `/accounts-payable/${st.bill}`);
    });
    await paso(own, 'propietario', 'Enviar a aprobación', async (p) => {
      await button(p, 'Enviar a aprobación').first().click();
      await p.waitForTimeout(1200);
    });
    await paso(own, 'propietario', 'Mirar la bandeja', async (p) => {
      await go(own, '/approvals');
      return (await p.locator('main, .dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 700);
    });
    await paso(own, 'propietario', 'Volver a la factura', async () => {
      await go(own, `/accounts-payable/${st.bill}`);
    });
    guarda();
  }
  if (parte === '7') {
    const dlg = (p) =>
      p
        .locator('[role="dialog"], [role="alertdialog"]')
        .filter({ visible: true })
        .first();
    await paso(
      own,
      'propietario',
      'Abrir la factura y enviarla a aprobación',
      async (p) => {
        await go(own, `/accounts-payable/${st.bill}`);
        await button(p, 'Enviar a aprobación').first().click();
        await p.waitForTimeout(700);
        const t = (await dlg(p).innerText()).replace(/\s+/g, ' ').slice(0, 260);
        await dlg(p).locator('button').filter({ visible: true }).last().click();
        await p.waitForTimeout(1500);
        return t;
      },
    );
    await paso(own, 'propietario', 'Qué ofrece la factura ahora', async (p) =>
      (
        await p
          .locator('.doc-actions, header, .document-shell__actions')
          .filter({ visible: true })
          .allInnerTexts()
      )
        .join(' ')
        .replace(/\s+/g, ' ')
        .slice(0, 260),
    );
    await paso(com, 'compras', 'La bandeja de Compras', async (p) => {
      await go(com, '/approvals');
      return (await p.locator('main, .dv-content-container').last().innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 420);
    });
    guarda();
  }
  if (parte === '8') {
    const texto = async (p) =>
      (await p.locator('.dv-content-container').last().innerText()).replace(
        /\s+/g,
        ' ',
      );
    await paso(
      own,
      'propietario',
      'Pulsar «Pagar» en la factura',
      async (p) => {
        p.setDefaultTimeout(8000);
        await go(own, `/accounts-payable/${st.bill}`);
        await action(p, 'Pagar').first().click();
        await p.waitForTimeout(1500);
        return (await texto(p)).slice(0, 420);
      },
    );
    await paso(own, 'propietario', 'Guardar el pago', async (p) => {
      const cta = p
        .locator(
          'vx-select[formcontrolname="bankAccountId"] input, #bankAccountId',
        )
        .filter({ visible: true })
        .first();
      const v = await cta.inputValue().catch(() => '');
      const b = p
        .locator('button')
        .filter({ hasText: /Registrar pago|Guardar|Pagar/ })
        .filter({ visible: true })
        .last();
      await b.click();
      await p.waitForTimeout(1800);
      const d = p
        .locator('[role="dialog"], [role="alertdialog"]')
        .filter({ visible: true });
      let t = '';
      if (await d.count()) {
        t = (await d.first().innerText()).replace(/\s+/g, ' ').slice(0, 240);
        await d
          .first()
          .locator('button')
          .filter({ visible: true })
          .last()
          .click();
        await p.waitForTimeout(1800);
      }
      return `cuenta «${v}» · pregunta: ${t}`;
    });
    await paso(own, 'propietario', 'Qué enseña el pago', async (p) =>
      (await texto(p)).slice(0, 420),
    );
    guarda();
  }
  if (parte === '9') {
    const texto = async (p) =>
      (await p.locator('.dv-content-container').last().innerText()).replace(
        /\s+/g,
        ' ',
      );
    const dlg = (p) =>
      p
        .locator('[role="dialog"], [role="alertdialog"]')
        .filter({ visible: true })
        .first();
    await paso(
      own,
      'propietario',
      'Pagar, aceptar el sobregiro y confirmar con la contraseña',
      async (p) => {
        p.setDefaultTimeout(8000);
        await go(own, `/accounts-payable/payments/new?billId=${st.bill}`);
        await p.waitForTimeout(900);
        await p
          .locator('button')
          .filter({ hasText: /Registrar pago/ })
          .filter({ visible: true })
          .last()
          .click();
        await p.waitForTimeout(900);
        await dlg(p)
          .locator('button')
          .filter({ hasText: 'Pagar de todos modos' })
          .click();
        await p.waitForTimeout(1500);
        const t = (await dlg(p).innerText()).replace(/\s+/g, ' ').slice(0, 200);
        await dlg(p)
          .locator('input[type="password"]')
          .fill(process.env.QA_PASSWORD);
        await dlg(p)
          .locator('button')
          .filter({ hasText: /Confirmar|Continuar|Verificar|Aceptar/ })
          .last()
          .click();
        await p.waitForTimeout(2500);
        return `pide: ${t}`;
      },
    );
    await paso(own, 'propietario', 'Qué enseña el pago', async (p) =>
      (await texto(p)).slice(0, 600),
    );
    const j = await (
      await own.context.request.get(`${API}/accounts-payable/${st.bill}`)
    ).json();
    console.log('la factura quedó', j.status, 'saldo', j.balance);
    guarda();
  }
  await own.save();
  await com.save();
  fs.writeFileSync(
    path.join(OUT, `compras-${process.argv[2]}.json`),
    JSON.stringify(pasos, null, 1),
  );
  await browser.close();
})().catch((e) => {
  console.error('FALLÓ', String(e.message).split('\n')[0]);
  process.exit(1);
});
