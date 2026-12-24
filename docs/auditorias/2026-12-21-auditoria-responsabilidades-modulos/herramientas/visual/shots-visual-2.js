/**
 * Auditoría visual #33 — segunda tanda de capturas, con los roles que el producto trae de fábrica y con
 * personas que solo tienen el permiso de su trabajo. Navegador real, empresa QA-DOCS33, datos QA-.
 *   node shots-visual-2.js <grupo>    grupos: consulta | miembro | contador | almacen | compras | propietario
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
  panel,
  action,
  button,
  toast,
} = require('./marcas');
const V = require('./comun').DIR;
const SHOTS = path.join(V, 'shots');
const ids = JSON.parse(
  fs.readFileSync(path.join(V, 'seed/documentos.json'), 'utf8'),
).ids;
const company = require('./comun').company;
const PEOPLE = {
  consulta: fs.readFileSync(path.join(V, 'viewer-email.txt'), 'utf8').trim(),
  miembro: 'qa-miembro33-visual@example.test',
  contador: 'qa-contador33-visual@example.test',
  almacen: 'qa-almacen33-visual@example.test',
  compras: 'qa-compras33-visual@example.test',
  propietario: company.people.find((p) => p.email.startsWith('qa-docs33'))
    .email,
};
const group = process.argv[2];
const only = process.argv.slice(3);
const flow = [];
const note = (t) => {
  flow.push(t);
  console.log(t);
};

async function shot(page, name, caption) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  note(`${name} — ${caption}`);
  await clear(page);
}
async function step(name, fn) {
  if (only.length && !only.some((o) => name.startsWith(o))) return;
  try {
    await fn();
  } catch (e) {
    note(
      `${name} — FALLÓ: ${String(e.message ?? e)
        .split('\n')[0]
        .slice(0, 200)}`,
    );
  }
}

const GROUPS = {
  async consulta(s) {
    const { page } = s;
    await step('v06c', async () => {
      await go(s, '/inventory/categories');
      const row = page.locator('tr', { hasText: 'QA-33 Bebidas' }).first();
      await mark(
        button(page, 'Nueva categoría'),
        'La API pide products:edit; esta persona solo tiene products:view',
        RED,
        'abajo',
      );
      for (const n of ['Editar', 'Retirar', 'Eliminar'])
        await mark(
          row.getByRole('button', { name: new RegExp(n, 'i') }),
          n === 'Retirar' ? 'Tres acciones que la API va a rechazar' : '',
          RED,
          'abajo',
        );
      await shot(
        page,
        'v06c-consulta-categorias-cuatro-acciones',
        'Categorías con products:view: cuatro acciones que la API rechaza',
      );
    });
    await step('v06f', async () => {
      await go(s, '/contacts/customers');
      const row = page.locator('tr', { hasText: 'QA-33 Colmado' }).first();
      await row.click({ button: 'right', position: { x: 420, y: 14 } });
      const menu = page
        .locator('[role="menu"]')
        .filter({ visible: true })
        .first();
      await menu.waitFor({ timeout: 6000 });
      const items = (await menu.innerText())
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
      await mark(
        menu,
        'Clic derecho: el menú sí respeta el permiso (sin Editar ni Eliminar)',
        GREEN,
        'derecha',
      );
      const actions = row.locator('td').last().locator('a, button');
      const total = await actions.count();
      for (let i = total - 2; i < total; i++)
        await mark(
          actions.nth(i),
          i === total - 2
            ? 'Misma fila: Editar y Eliminar siguen a la vista'
            : '',
          RED,
          'abajo',
        );
      await shot(
        page,
        'v06f-misma-fila-dos-reglas',
        `Clientes: el menú contextual ofrece [${items.join(' · ')}]; la fila enseña editar y eliminar`,
      );
      await page.keyboard.press('Escape');
    });
    await step('v06j', async () => {
      await go(s, `/inventory/transfers/${ids.transfer}`);
      const selects = page.locator('select').filter({ visible: true });
      await mark(
        selects.nth(0),
        'Origen y Destino vacíos: los almacenes exigen wms:view',
        AMBER,
        'abajo',
      );
      await mark(selects.nth(1), '', AMBER);
      await mark(
        button(page, 'Guardar'),
        'Persona de solo consulta (inventory:view_stock)',
        RED,
        'abajo',
      );
      await mark(
        button(page, 'Contabilizar'),
        'La API pide inventory:transfer',
        RED,
        'abajo',
      );
      await mark(button(page, 'Anular'), '', RED);
      await shot(
        page,
        'v06j-consulta-traslado-editable-sin-almacenes',
        'Traslado abierto con inventory:view_stock: formulario editable, tres acciones y almacenes en blanco',
      );
    });
    await step('v06l', async () => {
      await go(s, `/purchasing/orders/${ids.order}/edit`);
      await button(page, 'Aprobar').first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await mark(
        button(page, 'Aprobar'),
        'Aprobar una compra: la API pide procurement:approve; aquí solo se mira el estado',
        RED,
        'arriba',
      );
      await mark(button(page, 'Rechazar'), '', RED);
      await mark(button(page, 'Cancelar orden'), '', RED);
      await mark(button(page, 'Guardar'), '', RED);
      await shot(
        page,
        'v06l-consulta-orden-de-compra-aprobar',
        'Orden de compra con procurement:view: Guardar, Aprobar, Rechazar y Cancelar orden',
      );
    });
    await step('v06m', async () => {
      await go(s, '/accounting/reconciliation');
      await mark(
        action(page, 'Importar estado de cuenta'),
        'Solo tiene reconciliation:view',
        RED,
        'abajo',
      );
      await mark(action(page, 'Deshacer automáticas'), '', RED);
      await mark(action(page, 'Aplicar reglas'), '', RED);
      await mark(
        action(page, 'Conciliar'),
        'Concilia el movimiento con los libros: la API pide otro permiso',
        RED,
        'arriba',
      );
      await shot(
        page,
        'v06m-consulta-conciliacion-bancaria',
        'Conciliación con reconciliation:view: importar, deshacer, aplicar reglas y conciliar',
      );
    });
    await step('v06o', async () => {
      await go(s, `/payroll/runs/${ids.run}`);
      const dialog = page
        .locator('[role="dialog"]')
        .filter({ visible: true })
        .last();
      if (await dialog.count()) {
        await mark(
          dialog,
          'Bien hecho: ver sueldos pide la contraseña otra vez',
          GREEN,
          'abajo',
        );
        await shot(
          page,
          'v06o1-nomina-reautenticacion',
          'Abrir una nómina pide reautenticación',
        );
        await dialog.locator('input[type="password"]').fill('QaMiembro!2026');
        await button(page, 'Confirmar').click();
        await page.waitForTimeout(2500);
      }
      const names = ['Calcular', 'Aprobar', 'Marcar como pagada', 'Anular'];
      const present = [];
      for (const n of names) {
        const b = button(page, n);
        if (await b.count()) {
          present.push(n);
          await mark(
            b,
            n === 'Aprobar'
              ? 'Solo tiene payroll:view; la API pide payroll:approve'
              : '',
            RED,
            'abajo',
          );
        }
      }
      note(`   nómina: visibles ${present.join(', ') || 'ninguna'}`);
      await shot(
        page,
        'v06o2-consulta-nomina-aprobar',
        `Nómina con payroll:view: ${present.join(', ')}`,
      );
    });
    await step('v06p', async () => {
      await go(s, '#settings/users');
      await page
        .locator('tr', { hasText: 'QA Miembro33' })
        .first()
        .locator('button.btn-icon')
        .click();
      await page.waitForTimeout(500);
      const notice = page
        .getByText(/Solo lectura: cambiar esta sección/)
        .first();
      await mark(
        notice,
        'Bien hecho: el aviso de solo lectura',
        GREEN,
        'arriba',
      );
      const menu = page
        .locator('.menu-item', { hasText: 'Resetear contraseña' })
        .first();
      const box = await menu.locator('xpath=..').boundingBox();
      note(
        `   menú de Usuarios a 1500 px: ocupa de ${Math.round(box.x)} a ${Math.round(box.x + box.width)} px; la ventana termina en 1500`,
      );
      await mark(
        menu.locator('xpath=..'),
        'Pero el menú ofrece editar, resetear, cerrar la sesión, bloquear y eliminar',
        RED,
        'arriba',
      );
      await shot(
        page,
        'v06p-usuarios-solo-lectura-y-menu',
        'Usuarios: el aviso dice «Solo lectura» y el menú «…» ofrece cinco acciones de administración',
      );
    });
  },
  async miembro(s) {
    const { page } = s;
    await step('v18a', async () => {
      await go(s, '/sales/history');
      await mark(
        page.locator('a.menu-item', { hasText: 'Tickets' }),
        'El menú la ofrece con invoices:view',
        RED,
        'abajo',
      );
      await mark(
        page.getByText('No tienes permisos para realizar esta acción.'),
        'La API exige pos:view: la pantalla no puede funcionar',
        RED,
        'derecha',
      );
      await mark(
        button(page, 'Reintentar'),
        'Reintentar nunca servirá',
        AMBER,
        'abajo',
      );
      await shot(
        page,
        'v18a-miembro-tickets-pos',
        'Rol de fábrica «Miembro»: Tickets de punto de venta está en su menú y no puede abrirse',
      );
    });
    await step('v06k', async () => {
      await go(s, `/quotes/${ids.quote}/edit`);
      const customer = page
        .locator('input[placeholder^="Buscar o seleccionar"]')
        .filter({ visible: true })
        .first();
      await mark(
        customer,
        'La cotización sí tiene cliente: no se ve porque pide customers:view',
        AMBER,
        'arriba',
      );
      for (const n of [
        'Aceptada por el cliente',
        'Rechazada por el cliente',
        'Cancelar cotización',
      ])
        await mark(
          button(page, n),
          n.startsWith('Acept') ? 'Solo tiene invoices:view' : '',
          RED,
          'arriba',
        );
      await mark(button(page, 'Guardar'), '', RED);
      await shot(
        page,
        'v06k-miembro-cotizacion',
        'Rol de fábrica «Miembro»: cotización sin cliente a la vista y con acciones que la API rechaza',
      );
    });
  },
  async contador(s) {
    const { page } = s;
    await step('v06n', async () => {
      await go(s, '/accounting/periods');
      await mark(
        button(page, 'Cerrar período'),
        'El rol «Contador» no tiene accounting:close_period',
        RED,
        'abajo',
      );
      await shot(
        page,
        'v06n1-contador-cerrar-periodo',
        'Rol de fábrica «Contador»: Períodos ofrece «Cerrar período»',
      );
      await button(page, 'Cerrar período').first().click();
      await page.waitForTimeout(700);
      const ok = page
        .locator('[role="dialog"] .vx-dialog__footer button')
        .last();
      if (await ok.count()) await ok.click();
      const t = await toast(page);
      await mark(t.loc, 'Tras confirmar, la API lo rechaza', RED, 'abajo');
      await shot(
        page,
        'v06n2-contador-cerrar-periodo-rechazado',
        `Tras confirmar: «${t.text}»`,
      );
    });
    await step('v18c', async () => {
      await page.setViewportSize({ width: 1500, height: 1180 });
      const refused = [];
      page.on('response', (r) => {
        if (r.status() === 403 && /\/dashboard\//.test(r.url()))
          refused.push(r.url());
      });
      await go(s, '/overview');
      const h = page.getByText('Indicadores del negocio').first();
      await h.scrollIntoViewIfNeeded();
      await page
        .locator('text=Indicadores del negocio')
        .first()
        .evaluate((el) => {
          let p = el;
          while (
            p &&
            !(
              p.scrollHeight > p.clientHeight + 20 &&
              getComputedStyle(p).overflowY !== 'visible'
            )
          )
            p = p.parentElement;
          if (p) p.scrollTop += 420;
        });
      await page.waitForTimeout(1200);
      note(
        `   Inicio como Contador: ${refused.length} respuestas 403 de /dashboard/*`,
      );
      const skeleton = page
        .locator(
          '.dashboard [class*="skeleton"], app-kpi-card, [class*="skeleton"]',
        )
        .filter({ visible: true })
        .first();
      if (await skeleton.count())
        await mark(
          skeleton,
          'Sigue «cargando» para siempre: la API ya respondió 403',
          RED,
          'abajo',
        );
      const fake = page
        .getByText('No hay presupuesto definido para este período.')
        .filter({ visible: true })
        .first();
      if (await fake.count())
        await mark(
          fake,
          'No es cierto: respondió 403 (sin permiso), no «sin presupuesto»',
          RED,
          'abajo',
        );
      const honest = page
        .getByText('No se pudieron cargar los datos.')
        .filter({ visible: true })
        .first();
      if (await honest.count())
        await mark(
          honest,
          'El único que dice la verdad (aunque sin decir la causa)',
          GREEN,
          'abajo',
        );
      await shot(
        page,
        'v18c-contador-indicadores-sin-permiso',
        `Rol «Contador» en Inicio: los indicadores piden dashboard:view (${refused.length} respuestas 403)`,
      );
      await page.setViewportSize({ width: 1500, height: 900 });
    });
    await step('v18d', async () => {
      await go(s, '/accounting/partner-ledger');
      const picker = page
        .locator('input[placeholder="Elige un cliente"]')
        .filter({ visible: true })
        .first();
      await picker.click();
      await page.waitForTimeout(900);
      await page.getByRole('option').first().click();
      await page.waitForTimeout(1500);
      const err = page
        .getByText(/No tienes permisos/)
        .filter({ visible: true })
        .first();
      if (await err.count())
        await mark(
          err,
          'El estado de cuenta exige accounts_receivable:view, que el rol «Contador» no tiene',
          RED,
          'abajo',
        );
      await shot(
        page,
        'v18d-contador-mayor-de-terceros',
        'Rol «Contador»: el Mayor de terceros está en su menú y falla al elegir un cliente',
      );
    });
  },
  async almacen(s) {
    const { page } = s;
    await step('v18b', async () => {
      await go(s, '/masters/warehouses');
      const err = page
        .getByText(/No tienes permisos|no se pudieron|No se pud/i)
        .filter({ visible: true })
        .first();
      await mark(
        page.locator('a.menu-item', { hasText: 'Almacenes' }),
        'En su menú (inventory:view_stock)',
        RED,
        'derecha',
      );
      if (await err.count())
        await mark(err, 'La API exige wms:view', RED, 'derecha');
      await shot(
        page,
        'v18b1-almacen-no-ve-almacenes',
        'Persona de almacén con permisos de inventario: «Almacenes» no carga',
      );
      await go(s, '/inventory/transfers/new');
      const selects = page.locator('select').filter({ visible: true });
      const options = (
        await selects.nth(0).locator('option').allInnerTexts()
      ).filter((o) => o.trim() && !/^Elige/.test(o.trim()));
      note(`   almacenes que puede elegir: ${options.length}`);
      await mark(
        selects.nth(0),
        `Tiene inventory:transfer, pero no hay ningún almacén que elegir (${options.length})`,
        RED,
        'abajo',
      );
      await mark(selects.nth(1), '', RED);
      await shot(
        page,
        'v18b2-almacen-no-puede-trasladar',
        'Con inventory:transfer no se puede crear un traslado: no hay almacenes que elegir',
      );
    });
  },
  async compras(s) {
    const { page } = s;
    await step('v18e', async () => {
      await go(s, '/purchasing/landed-costs');
      const err = page
        .locator('.ls__state-title')
        .filter({ visible: true })
        .first();
      note(
        `   mensaje de error que ve la persona: «${(await err.innerText()).trim()}»`,
      );
      await mark(
        err,
        'El mensaje de error es la palabra «true»',
        RED,
        'derecha',
      );
      await shot(
        page,
        'v18e1-compras-costos-de-importacion',
        'Persona de compras (procurement:manage): Costos de importación depende de wms:*',
      );
      await go(s, '/purchasing/receipts/new');
      await shot(
        page,
        'v18e2-compras-recepcion',
        'Persona de compras: nueva recepción sin wms:view',
      );
    });
  },
  async propietario(s) {
    const { page } = s;
    await step('v20', async () => {
      await go(s, '/accounting/chart-of-accounts');
      await page.waitForTimeout(800);
      const trash = page
        .locator('button.icon-button.delete')
        .filter({ visible: true });
      note(
        `   plan de cuentas: ${await trash.count()} papeleras visibles sin desplegar`,
      );
      for (let i = 0; i < 5 && !(await trash.count()); i++) {
        const t = page
          .locator('button.expand-btn[aria-expanded="false"]')
          .filter({ visible: true });
        if (await t.count()) await t.first().click();
        await page.waitForTimeout(500);
      }
      const refused = [];
      page.on('response', (r) => {
        if (r.request().method() === 'DELETE')
          refused.push(
            `${r.status()} ${r
              .url()
              .replace(/.*\/api\/v1/, '')
              .replace(/[0-9a-f-]{36}/, ':id')}`,
          );
      });
      await trash.first().scrollIntoViewIfNeeded();
      await mark(
        trash.first(),
        'Propietario (permiso *): eliminar una cuenta',
        RED,
        'arriba',
      );
      await shot(
        page,
        'v20a-propietario-eliminar-cuenta',
        'Plan de cuentas como propietario: la papelera',
      );
      await trash.first().click();
      await page.waitForTimeout(700);
      await page
        .locator('[role="dialog"] .vx-dialog__footer button')
        .last()
        .click();
      const t = await toast(page);
      note(`   DELETE → ${refused.join(', ')} · «${t.text}»`);
      await mark(
        t.loc,
        `DELETE /chart-of-accounts/:id → HTTP ${refused[0]?.split(' ')[0]}: esa ruta no existe en la API`,
        RED,
        'abajo',
      );
      await shot(
        page,
        'v20b-propietario-eliminar-cuenta-404',
        `Tras confirmar: «${t.text}»`,
      );
    });
    await step('v08a', async () => {
      await page.setViewportSize({ width: 1500, height: 1640 });
      await go(s, '/overview');
      await page.locator('nav.rail button[title="Contabilidad"]').click();
      await page.waitForTimeout(900);
      const entry = (t) =>
        page
          .locator('nav.sidebar a.menu-item')
          .filter({ has: page.getByText(t, { exact: true }) });
      for (const [t, label, color] of [
        ['Ejecutar depreciación', 'Una acción, no un documento', AMBER],
        [
          'Cierre — anual',
          'Etiqueta con «—»; el cierre de período va en otra entrada',
          AMBER,
        ],
        [
          'Ajustes de auditoría',
          'Se abre con audit:view_trail (el permiso de la pista)',
          AMBER,
        ],
        [
          'Plan de cuentas',
          'La pestaña y el título dicen «Catálogo de cuentas»',
          AMBER,
        ],
        [
          'Conciliación registro↔mayor',
          'Un símbolo «↔» y el texto cortado, sin descripción emergente',
          AMBER,
        ],
        [
          'Impuestos',
          'La lista aquí; su política en Ajustes › Políticas contables',
          RED,
        ],
        [
          'Monedas',
          'La lista aquí; su política en Ajustes › Políticas contables',
          RED,
        ],
        [
          'Tipos de cambio',
          'La lista aquí; su política en Ajustes › Políticas contables',
          RED,
        ],
        [
          'Condiciones de pago',
          'De Ventas y Compras; permiso de Tesorería; la pestaña dice «Términos de pago»',
          RED,
        ],
      ])
        await mark(entry(t), label, color, 'derecha');
      note(
        `   entradas de Contabilidad: ${await page.locator('nav.sidebar a.menu-item').count()}`,
      );
      await shot(
        page,
        'v08a-contabilidad-32-entradas-en-una-barra',
        'Contabilidad: 32 entradas en una sola barra',
      );
      await page.setViewportSize({ width: 1500, height: 900 });
    });
    await step('v22', async () => {
      const browser = page.context().browser();
      const state = await page.context().storageState();
      // Teléfono: se abre la ventana un poco más ancha SOLO para enseñar lo que la persona no ve.
      const phone = await browser.newContext({
        storageState: state,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
        locale: 'es-DO',
      });
      const p1 = await phone.newPage();
      await p1.goto(`${s.base}/overview`);
      await p1.waitForSelector('app-status-bar');
      await p1.waitForTimeout(2200);
      const parts = await p1.evaluate(() =>
        [...document.querySelectorAll('header button')]
          .filter(
            (b) =>
              b.getBoundingClientRect().left > 380 &&
              b.getBoundingClientRect().width,
          )
          .map((b) =>
            (
              b.getAttribute('aria-label') ||
              b.title ||
              'Menú de la cuenta'
            ).trim(),
          ),
      );
      note(`   teléfono 390 px: fuera de la pantalla → ${parts.join(' · ')}`);
      await p1.screenshot({
        path: path.join(SHOTS, 'v22a-telefono-sin-menu-de-la-cuenta.png'),
      });
      note(
        'v22a-telefono-sin-menu-de-la-cuenta — Teléfono: la barra superior termina en el copiloto; faltan avisos, tema y cuenta',
      );
      await p1.goto(`${s.base}/accounting/reconciliation`);
      await p1
        .waitForLoadState('networkidle', { timeout: 9000 })
        .catch(() => {});
      await p1.waitForTimeout(1200);
      await p1.screenshot({
        path: path.join(SHOTS, 'v22b-telefono-conciliacion-sin-margen.png'),
      });
      note(
        'v22b-telefono-conciliacion-sin-margen — Teléfono: la conciliación toca los dos bordes',
      );
      await phone.close();
      const dark = await browser.newContext({
        storageState: state,
        viewport: { width: 1500, height: 900 },
        deviceScaleFactor: 2,
        colorScheme: 'dark',
        locale: 'es-DO',
      });
      const p2 = await dark.newPage();
      await p2.goto(`${s.base}/invoices`);
      await p2.waitForSelector('app-status-bar');
      await p2.waitForTimeout(2500);
      if (
        !(await p2.evaluate(() => {
          const c = getComputedStyle(document.body)
            .backgroundColor.match(/\d+/g)
            .map(Number);
          return c[0] < 90;
        }))
      ) {
        await p2.locator('app-theme-toggle button').first().click();
        await p2.waitForTimeout(700);
      }
      await mark(
        p2.locator('nav.sidebar a.menu-item.active'),
        'Contraste 2.26:1 (WCAG pide 4.5:1): lo seleccionado es lo que peor se lee',
        RED,
        'abajo',
      );
      await p2.screenshot({
        path: path.join(SHOTS, 'v22c-modo-oscuro-contraste-del-menu.png'),
      });
      note(
        'v22c-modo-oscuro-contraste-del-menu — Modo oscuro: la entrada seleccionada del menú tiene contraste 2.26:1',
      );
      await dark.close();
    });
    await step('v19', async () => {
      await go(s, '#settings/roles');
      await shot(
        page,
        'v19a-roles-de-fabrica',
        'Ajustes › Roles: los roles que trae el producto',
      );
    });
    await step('v09d', async () => {
      await go(s, '/accounting/reconciliation');
      await mark(
        page.locator('a.menu-item', { hasText: 'Conciliación' }),
        '1 · Menú: «Conciliación — manual»',
        AMBER,
        'arriba',
      );
      await mark(
        page.locator('.dv-active-tab, .dv-tab.dv-active-tab').last(),
        '2 · Pestaña',
        AMBER,
        'abajo',
      );
      await mark(
        page.getByRole('heading', { name: 'Conciliación bancaria' }),
        '3 · Título: «Conciliación bancaria»',
        AMBER,
        'abajo',
      );
      const title = await page
        .locator('.dv-active-tab')
        .last()
        .innerText()
        .catch(() => '');
      await shot(
        page,
        'v09d-conciliacion-tres-nombres-y-sin-margen',
        `Conciliación: menú, pestaña («${title.replace(/\s+/g, ' ').trim()}») y título dicen tres cosas, y el contenido toca el borde`,
      );
    });
  },
};

(async () => {
  const browser = await chromium.launch();
  const s = await openAs(browser, PEOPLE[group], {
    password: group === 'propietario' ? 'QaVerificador!2026' : 'QaMiembro!2026',
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: 2,
  });
  await GROUPS[group](s);
  await s.save();
  await browser.close();
  fs.writeFileSync(
    path.join(V, `flujo2-${group}${only.length ? '-parcial' : ''}.txt`),
    flow.join('\n') + '\n',
  );
})().catch((e) => {
  console.error(String(e).slice(0, 400));
  process.exit(1);
});
