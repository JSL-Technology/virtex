/**
 * Auditoría visual #33 — cuarta tanda: lo que tiene consecuencias y no pregunta. Navegador real, empresa
 * QA-DOCS33, datos QA-. QA_PASSWORD=… node shots-visual-4.js <pasos…>
 * v31a crea un régimen de retención QA y la propia prueba lo elimina; v31b crea un borrador de factura, corta en
 * el navegador la petición que lo emitiría (nada se emite) y borra el borrador. La empresa QA queda como estaba.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { openAs } = require('./sesion');
const {
  RED,
  GREEN,
  AMBER,
  mark,
  clear,
  go,
  action,
  button,
} = require('./marcas');
const V = require('./comun').DIR;
const SHOTS = path.join(V, 'shots');
const company = require('./comun').company;
const ids = JSON.parse(
  fs.readFileSync(path.join(V, 'seed/documentos.json'), 'utf8'),
).ids;
const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const only = process.argv.slice(2);
const note = (t) => console.log(t);
const shot = async (page, name, caption) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  note(`${name} — ${caption}`);
  await clear(page);
};
const step = async (name, fn) => {
  if (!only.includes(name)) return;
  try {
    await fn();
  } catch (e) {
    note(
      `${name} — FALLÓ: ${String(e.message ?? e)
        .split('\n')[0]
        .slice(0, 260)}`,
    );
    process.exitCode = 1;
  }
};
const API = 'http://localhost:3000/api/v1';
async function call(context, method, url, data) {
  const token =
    (await context.cookies()).find((c) => /XSRF-TOKEN$/.test(c.name))?.value ??
    '';
  const res = await context.request.fetch(API + url, {
    method,
    data,
    headers: {
      'x-xsrf-token': token,
      origin: 'http://localhost:4200',
      'idempotency-key': `qa-33-v4-${Date.now()}`,
    },
  });
  return { status: res.status(), json: await res.json().catch(() => null) };
}
const list = (j) =>
  Array.isArray(j) ? j : (j?.items ?? j?.data ?? j?.rows ?? []);
const dialogs = (page) =>
  page
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ visible: true });
const today = new Date().toISOString().slice(0, 10);

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, OWNER, {
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  const { page, context } = s;

  await step('v29c', async () => {
    await go(s, '/accounting/treasury');
    await page.waitForTimeout(1500);
    const texto = page
      .getByText('No hay transferencias registradas.')
      .filter({ visible: true })
      .first();
    await texto.scrollIntoViewIfNeeded();
    const botones = await page
      .locator('main button, main a')
      .filter({ visible: true })
      .allInnerTexts();
    note(
      `   acciones de la pantalla: ${JSON.stringify(botones.map((b) => b.trim()).filter(Boolean))}`,
    );
    await mark(
      texto,
      'La API transfiere entre cuentas propias; ninguna pantalla lo ofrece',
      RED,
      'abajo',
    );
    await shot(
      page,
      'v29c-transferencias-que-nadie-puede-registrar',
      'Tesorería › Posición de efectivo: la lista de transferencias existe y no hay cómo registrar una',
    );
  });

  await step('v29d', async () => {
    const proveedores = list((await call(context, 'GET', '/suppliers')).json);
    const proveedor =
      proveedores.find((p) => /QA-/.test(p.name ?? p.legalName ?? '')) ??
      proveedores[0];
    const hecha = await call(context, 'POST', '/procurement/rfqs', {
      title: 'QA-33 Solicitud de prueba',
      supplierIds: [proveedor.id],
      lines: [{ description: 'QA-33 Artículo de prueba', quantity: 5 }],
    });
    if (hecha.status >= 300)
      throw new Error(
        `crear solicitud → ${hecha.status} ${JSON.stringify(hecha.json).slice(0, 200)}`,
      );
    await go(s, '/purchasing/rfqs');
    await page.waitForTimeout(1200);
    await mark(
      page.locator('section.form-section').first(),
      'El alta, la lista y el documento abierto, en una sola pantalla',
      AMBER,
      'arriba',
    );
    await shot(
      page,
      'v16b-alta-lista-y-documento-en-una-pantalla',
      'Compras › Solicitudes de cotización: tres trabajos en una pantalla',
    );
    const fila = page.locator('tr', { hasText: hecha.json.number }).first();
    await fila.getByRole('button', { name: 'Abrir' }).click();
    const enviar = page.getByRole('button', {
      name: 'Enviar a los proveedores',
    });
    await enviar.scrollIntoViewIfNeeded();
    const respuestas = [];
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().includes('/api/v1/'))
        respuestas.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    await enviar.click();
    const aviso = page
      .getByText('Solicitud enviada: ya puedes registrar cotizaciones.')
      .first();
    await aviso.waitFor({ timeout: 6000 });
    note(`   ${hecha.json.number} · ${JSON.stringify(respuestas)}`);
    await mark(
      aviso,
      'Dice «enviada»: no salió ningún correo ni existe un PDF',
      RED,
      'derecha',
    );
    const detalle = page
      .locator('section.form-section', { hasText: 'Invitados' })
      .last();
    await mark(
      page.locator('tr', { hasText: hecha.json.number }).first(),
      'Solo cambió el estado',
      AMBER,
      'arriba',
    );
    note(
      `   detalle: ${(await detalle.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`,
    );
    await shot(
      page,
      'v29d-solicitud-enviada-que-no-se-envia',
      'Compras › Solicitudes de cotización: «Enviar a los proveedores» solo cambia el estado',
    );
    note(`   id ${hecha.json.id}`);
  });

  await step('v05b', async () => {
    await go(s, '#settings/ai');
    await page.waitForTimeout(2500);
    const tarjeta = page.locator('article.ag__card').first();
    await tarjeta.scrollIntoViewIfNeeded();
    note(
      '   ' + (await tarjeta.innerText()).replace(/\s+/g, ' ').slice(0, 420),
    );
    await mark(
      tarjeta,
      'La única puerta del agente que crea órdenes de compra',
      RED,
      'abajo',
    );
    await shot(
      page,
      'v05b-el-agente-de-compras-vive-en-ajustes',
      'Ajustes › Inteligencia artificial: el agente de reposición',
    );
  });

  await step('v05c', async () => {
    await go(s, '#settings/ai');
    await page.waitForTimeout(2500);
    const motor = page.locator('details.ai-admin__ops');
    if ((await motor.getAttribute('open')) === null)
      await motor.locator('summary').click();
    await page.waitForTimeout(700);
    const frase = page
      .getByText('Es estado de operación, no un ajuste')
      .first();
    await frase.scrollIntoViewIfNeeded();
    await mark(frase, 'La propia pantalla lo dice', RED, 'abajo');
    await shot(
      page,
      'v05c-es-estado-de-operacion-no-un-ajuste',
      'Ajustes › Inteligencia artificial: ejecuciones del motor',
    );
  });

  await step('v31a', async () => {
    const made = await call(
      context,
      'POST',
      '/localization/withholding-regimes',
      {
        code: 'QA-33',
        label: 'QA-33 Régimen de prueba',
        kind: 'INCOME',
        rate: 0.1,
        payers: ['COMPANY'],
        scope: 'SERVICES',
        legalBasis: 'QA-33 Dato sintético',
      },
    );
    if (made.status >= 300)
      throw new Error(
        `crear régimen → ${made.status} ${JSON.stringify(made.json).slice(0, 200)}`,
      );
    await go(s, '#settings/withholding-regimes');
    const row = page.locator('tr', { hasText: 'QA-33' }).first();
    await row.scrollIntoViewIfNeeded();
    const settings = await dialogs(page).count();
    await mark(
      row.getByRole('button', { name: 'Eliminar' }),
      'Un clic borra el régimen: ni pregunta ni «deshacer»',
      RED,
      'abajo',
    );
    await shot(
      page,
      'v31a-regimen-eliminar-antes',
      'Ajustes › Regímenes de retención: la fila con «Eliminar»',
    );
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'DELETE', {
        timeout: 15000,
      }),
      row.getByRole('button', { name: 'Eliminar' }).click(),
    ]);
    const asked = (await dialogs(page).count()) - settings;
    await page.waitForTimeout(1200);
    const left = await page.locator('tr', { hasText: 'QA-33' }).count();
    note(
      `   DELETE → HTTP ${res.status()} · preguntas nuevas: ${asked} · filas QA-33 que quedan: ${left}`,
    );
    await shot(
      page,
      'v31b-regimen-eliminado-sin-preguntar',
      'La misma pantalla un segundo después: el régimen ya no existe',
    );
  });

  await step('v31b', async () => {
    const body = {
      customerId: ids.customer,
      issueDate: today,
      dueDate: today,
      notes: 'QA-33 borrador de prueba',
      issue: false,
      lineItems: [
        {
          productId: ids.product,
          description: 'QA-33 Línea',
          quantity: 1,
          unitPrice: 100,
        },
      ],
    };
    const made = await call(context, 'POST', '/invoices', body);
    if (made.status >= 300)
      throw new Error(
        `crear borrador → ${made.status} ${JSON.stringify(made.json).slice(0, 300)}`,
      );
    const id = made.json.id;
    note(`   borrador ${made.json.invoiceNumber} · estado ${made.json.status}`);
    try {
      await go(s, `/invoices/${id}`);
      const issue = page
        .locator('button')
        .filter({ hasText: /^\s*Emitir\b/ })
        .filter({ visible: true })
        .first();
      await issue.click();
      await page.waitForTimeout(2500);
      const d = dialogs(page).last();
      note(
        `   desde el detalle: ${(await d.innerText()).replace(/\s+/g, ' ').slice(0, 420)}`,
      );
      await mark(
        d,
        'Desde el detalle: antes de emitir enseña qué va a pasar',
        GREEN,
      );
      await shot(
        page,
        'v31c-emitir-desde-el-detalle-explica',
        'Detalle del borrador › Emitir: vista previa de los efectos',
      );
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const sent = [];
      await page.route(/\/api\/v1\/invoices\/[^/]+\/issue(\?|$)/, (route) => {
        sent.push(
          `${route.request().method()} /invoices/:id/issue (cortada en el navegador)`,
        );
        return route.abort();
      });
      page.on('response', (r) => {
        if (
          /\/api\/v1\/invoices\/[0-9a-f-]+$/.test(r.url()) &&
          r.request().method() !== 'GET' &&
          r.request().method() !== 'OPTIONS'
        )
          sent.push(
            `${r.request().method()} /invoices/:id → HTTP ${r.status()}`,
          );
      });
      // La empresa QA no tiene RNC: para probar el botón, el navegador recibe «lista para emitir». No llega a emitirse nada.
      await page.route(/\/api\/v1\/invoices\/context(\?|$)/, async (route) => {
        const r = await route.fetch();
        await route.fulfill({
          response: r,
          json: { ...(await r.json()), ready: true, blockers: [] },
        });
      });
      await go(s, `/invoices/${id}/edit`);
      await page.waitForTimeout(1500);
      const direct = action(page, 'Emitir factura').first();
      note(
        `   en el formulario: botón ${(await direct.isEnabled()) ? 'disponible' : 'deshabilitado'}`,
      );
      await mark(
        direct,
        'Desde el formulario: emite con un solo clic, sin enseñar los efectos ni preguntar',
        RED,
        'abajo',
      );
      await shot(
        page,
        'v31d-emitir-desde-el-formulario-no-pregunta',
        'Formulario del borrador › Emitir factura',
      );
      await direct.click();
      await page.waitForTimeout(2500);
      note(
        `   un clic → ${sent.join(' + ') || 'nada enviado'} · diálogos: ${await dialogs(page).count()}`,
      );
      await page.unroute(/\/api\/v1\/invoices\/[^/]+\/issue(\?|$)/);
    } finally {
      const gone = await call(context, 'DELETE', `/invoices/${id}`);
      note(`   borrador de prueba borrado → HTTP ${gone.status}`);
    }
  });

  // El diálogo que explica lo que va a pasar, hecho a mano en la pantalla: se mide qué hay encima de él.
  await step('v32a', async () => {
    const body = {
      customerId: ids.customer,
      issueDate: today,
      dueDate: today,
      notes: 'QA-33 borrador de prueba',
      issue: false,
      lineItems: [
        {
          productId: ids.product,
          description: 'QA-33 Línea',
          quantity: 1,
          unitPrice: 100,
        },
      ],
    };
    const made = await call(context, 'POST', '/invoices', body);
    const id = made.json.id;
    try {
      for (const width of [1500, 1280]) {
        await page.setViewportSize({ width, height: 860 });
        await go(s, `/invoices/${id}`);
        await page
          .locator('button')
          .filter({ hasText: /^\s*Emitir\b/ })
          .filter({ visible: true })
          .first()
          .click();
        await page.waitForTimeout(2000);
        const m = await page.evaluate(() => {
          const d = document.querySelector('.preview-panel');
          const b = d.getBoundingClientRect();
          const mid = b.top + b.height / 2;
          let covered = 0;
          for (let x = b.left + 1; x < b.right; x += 2)
            if (!d.contains(document.elementFromPoint(x, mid))) covered += 2;
          const top = (el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2,
            );
            return el === hit || el.contains(hit);
          };
          const behind = [
            ...document.querySelectorAll('button, a, input'),
          ].filter((e) => !d.contains(e) && e.offsetParent && top(e));
          return {
            ancho: Math.round(b.width),
            tapado: covered,
            foco_dentro: d.contains(document.activeElement),
            foco_en: (
              document.activeElement?.innerText ||
              document.activeElement?.tagName ||
              ''
            )
              .trim()
              .slice(0, 40),
            siguen_activos: behind.length,
            ejemplos: behind
              .map((e) =>
                (e.innerText || e.getAttribute('aria-label') || '').trim(),
              )
              .filter((t) =>
                /Enviar|Copiar a|Imprimir|Clientes|Cobranza/.test(t),
              )
              .slice(0, 5),
          };
        });
        note(`   ventana ${width}: ${JSON.stringify(m)}`);
        if (width === 1280) {
          await mark(
            page.locator('#issue-preview-title'),
            `${m.tapado} de sus ${m.ancho} px quedan debajo del menú lateral: no se lee el principio`,
            RED,
            'arriba',
          );
          await mark(
            action(page, 'Enviar'),
            `${m.siguen_activos} controles de detrás siguen respondiendo al clic`,
            RED,
            'abajo',
          );
          await shot(
            page,
            'v32a-dialogo-de-emision-tapado-por-el-menu',
            'Factura › Emitir comprobante, ventana de 1280 px',
          );
        }
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }
    } finally {
      const gone = await call(context, 'DELETE', `/invoices/${id}`);
      note(`   borrador de prueba borrado → HTTP ${gone.status}`);
      await page.setViewportSize({ width: 1500, height: 900 });
    }
  });

  // La captura de axe para «button-name», con los nodos que da la propia herramienta.
  await step('v15a', async () => {
    const e = JSON.parse(
      fs.readFileSync(path.join(V, 'axe-resultados.json'), 'utf8'),
    ).resumen.find((x) => x.id === 'button-name');
    await go(s, '#settings/users');
    await page.waitForTimeout(1200);
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const targets = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: { type: 'rule', values: ['button-name'] },
        })
      ).violations.flatMap((v) => v.nodes.map((n) => n.target[0])),
    );
    note(
      `   button-name ahora: ${targets.length} nodos · en el escaneo: ${e.nodos} en ${e.pantallas} pantalla(s)`,
    );
    for (const [i, t] of targets.slice(0, 6).entries())
      await mark(
        page.locator(t),
        i === 0
          ? `${e.id} (${e.impact}): ${targets.length} botones sin nombre; el lector de pantalla solo dice «botón»`
          : '',
        RED,
      );
    await shot(
      page,
      'v15a-axe-button-name',
      'Ajustes › Usuarios: botones sin nombre accesible',
    );
  });

  // La indicación que da el producto, seguida al pie de la letra.
  await step('v33a', async () => {
    await go(s, '/invoices/new');
    await page.waitForTimeout(1500);
    const text = page.getByText(/Ajustes › Finanzas/).first();
    if (!(await text.isVisible().catch(() => false))) {
      await page
        .getByRole('tab', { name: /Fiscal y cobro/ })
        .filter({ visible: true })
        .first()
        .click();
      await page.waitForTimeout(700);
    }
    await text.scrollIntoViewIfNeeded({ timeout: 8000 });
    await mark(text, 'Una sección que no existe', RED, 'abajo');
    await shot(
      page,
      'v33a-indicacion-ajustes-finanzas',
      `Factura nueva › Fiscal y cobro: «${(await text.innerText()).replace(/\s+/g, ' ').slice(0, 220)}»`,
    );
  });
  await step('v33b', async () => {
    await go(s, '#settings/default-accounts');
    await page.waitForTimeout(900);
    const search = page.locator('aside.sm-sidebar input').first();
    await search.fill('Finanzas');
    await page.waitForTimeout(700);
    const nav = page.locator('nav.sm-nav').first();
    note(
      `   buscar «Finanzas» en Configuración: ${(await nav.innerText()).replace(/\s+/g, ' ').slice(0, 220) || '(vacío)'}`,
    );
    await mark(
      page.locator('aside.sm-sidebar'),
      'La ventana se llama «Configuración» y no tiene ninguna sección «Finanzas»',
      RED,
      'derecha',
    );
    await shot(
      page,
      'v33b-configuracion-no-tiene-finanzas',
      'Configuración › Buscar «Finanzas»',
    );
  });

  // Buena práctica del propio producto: pregunta al servidor quién usa el registro antes de ofrecer borrarlo.
  await step('v31e', async () => {
    await go(s, '/contacts/customers');
    const row = page
      .locator('tr', { hasText: /QA/ })
      .filter({ visible: true })
      .first();
    await row.locator('button.delete').first().click();
    await page.waitForTimeout(1500);
    const d = dialogs(page).last();
    note(
      `   cliente en uso: ${(await d.innerText()).replace(/\s+/g, ' ').slice(0, 360)}`,
    );
    await mark(
      d,
      'Buena práctica: dice qué lo usa y ofrece desactivarlo',
      GREEN,
    );
    await shot(
      page,
      'v31e-borrado-seguro-de-un-cliente',
      'Clientes › Eliminar: borrado seguro',
    );
    await page.keyboard.press('Escape');
  });

  await s.save();
  await browser.close();
})();
