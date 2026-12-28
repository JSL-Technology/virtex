/**
 * Auditoría visual #33 — capturas en vivo de lo que ve cada persona (navegador real contra el
 * cliente en :4200 y la API en :3000, empresa QA-DOCS33, datos QA-).
 *
 *   node shots-visual.js consulta   → «QA Consulta33», solo consulta en 21 permisos (patrón H-02)
 *   node shots-visual.js lector     → «QA LectorDocs», solo documents:view
 *   node shots-visual.js propietario → el mapa de menús y ajustes, y las responsabilidades repartidas
 *
 * Marca en rojo lo que falla y en verde lo que está bien. Escribe cada paso en el flujo (.txt).
 */
const { chromium } = require('playwright');
const fs = require('fs');

const { DIR: V, SHOTS } = require('./comun');
fs.mkdirSync(SHOTS, { recursive: true });
const company = require('./comun').company;
const OWNER = company.people.find((p) => p.email.startsWith('qa-docs33')).email;
const READER = company.people.find((p) =>
  p.email.startsWith('qa-lectordocs'),
).email;
const VIEWER = fs.readFileSync(`${V}/viewer-email.txt`, 'utf8').trim();
const RED = '#d92d20';
const GREEN = '#067647';
const AMBER = '#b54708';

const mode = process.argv[2] || 'consulta';
const flow = [];
const note = (line) => {
  flow.push(line);
  console.log(line);
};

async function mark(locator, label, color = RED) {
  await locator.evaluate(
    (el, [text, c]) => {
      el.style.outline = `3px solid ${c}`;
      el.style.outlineOffset = '2px';
      if (!text) return;
      const tag = document.createElement('span');
      tag.textContent = text;
      tag.setAttribute('data-qa33-tag', '');
      Object.assign(tag.style, {
        position: 'absolute',
        zIndex: 99999,
        background: c,
        color: '#fff',
        font: '600 11px/1.3 system-ui, sans-serif',
        padding: '2px 6px',
        borderRadius: '4px',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        left: '0px',
        top: '0px',
      });
      document.body.appendChild(tag);
      const box = el.getBoundingClientRect();
      const width = tag.getBoundingClientRect().width;
      const left = Math.min(
        box.left + window.scrollX,
        window.scrollX + document.documentElement.clientWidth - width - 8,
      );
      tag.style.left = `${Math.max(4, left)}px`;
      tag.style.top = `${Math.max(4, box.top + window.scrollY - 20)}px`;
    },
    [label, color],
  );
}

/** Una etiqueta a la derecha del elemento, para listas apretadas donde arriba no cabe. */
async function markRight(locator, label, color = RED) {
  await locator.evaluate(
    (el, [text, c]) => {
      el.style.outline = `3px solid ${c}`;
      el.style.outlineOffset = '1px';
      const tag = document.createElement('span');
      tag.textContent = text;
      tag.setAttribute('data-qa33-tag', '');
      Object.assign(tag.style, {
        position: 'absolute',
        zIndex: 99999,
        background: c,
        color: '#fff',
        font: '600 11px/1.3 system-ui, sans-serif',
        padding: '2px 6px',
        borderRadius: '4px',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
      });
      document.body.appendChild(tag);
      const box = el.getBoundingClientRect();
      tag.style.left = `${box.right + window.scrollX + 10}px`;
      tag.style.top = `${box.top + window.scrollY + Math.max(0, (box.height - 18) / 2)}px`;
    },
    [label, color],
  );
}

async function clearMarks(page) {
  await page.evaluate(() => {
    document.querySelectorAll('[data-qa33-tag]').forEach((tag) => tag.remove());
    document.querySelectorAll('*').forEach((el) => {
      if (el.style && el.style.outline) el.style.outline = '';
    });
  });
}

async function toastText(page, timeout = 30000) {
  const toast = page.locator('app-toast').last();
  await toast.waitFor({ timeout });
  await page.waitForTimeout(500);
  return (await toast.innerText()).replace(/\s+/g, ' ').trim();
}

async function dismissToasts(page) {
  await page.evaluate(() =>
    document.querySelectorAll('app-toast').forEach((el) => el.remove()),
  );
}

async function signIn(
  browser,
  email,
  password,
  viewport = { width: 1500, height: 900 },
) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'es-DO',
  });
  const page = await context.newPage();
  await page.goto('http://localhost:4200/es/auth/login');
  await page.locator('input[autocomplete="username"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/e\//, { timeout: 90000 });
  await page.waitForTimeout(2500);
  const base = page.url().replace(/(\/e\/[^/#?]+).*/, '$1');
  return { context, page, base };
}

async function open(page, base, path, waitText) {
  await page.goto(`${base}${path}`);
  if (waitText)
    await page.getByText(waitText).first().waitFor({ timeout: 45000 });
  await page.waitForTimeout(1500);
}

async function rail(page, title) {
  await page.locator(`nav.rail button[title="${title}"]`).click();
  await page.waitForTimeout(900);
}

const sidebar = (page) => page.locator('nav.sidebar');
const sidebarItem = (page, text) =>
  sidebar(page).getByText(text, { exact: true }).first();
const groupTitle = (page, re) =>
  sidebar(page).locator('h3.group-title').filter({ hasText: re }).first();

async function step(label, fn) {
  try {
    await fn();
  } catch (error) {
    note(`✗ ${label}: ${String(error.message || error).split('\n')[0]}`);
  }
}

async function shot(page, name) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  note(`  → captura ${name}.png`);
}

// ── Consulta33: solo consulta en 21 permisos ────────────────────────────────────────────────────
async function consulta(browser) {
  const { page, base } = await signIn(browser, VIEWER, 'QaMiembro!2026');
  note(
    'Sesión de «QA Consulta33» (rol de solo consulta en 21 permisos: hcm:view, products:view, customers:view, coa:view, treasury:view, invoices:view…)',
  );

  await step('Departamentos', async () => {
    await open(page, base, '/hcm/departments', 'QA-33 Administración');
    const row = page.locator('tr', { hasText: 'QA-33 Administración' }).first();
    const edit = row.locator('button[aria-label="Editar"]').first();
    const del = row.locator('button[aria-label="Eliminar"]').first();
    note(
      `Departamentos: «Nuevo departamento» visible: ${await page
        .getByText('Nuevo departamento')
        .first()
        .isVisible()
        .catch(
          () => false,
        )}; en la fila, Editar visible: ${await edit.isVisible()}, Eliminar visible: ${await del.isVisible()}`,
    );
    await mark(edit, 'Solo consulta (hcm:view) y ve «Editar»');
    await mark(del, '…y «Eliminar»');
    await shot(page, 'v06a-consulta-departamentos-ve-editar-y-eliminar');
    await clearMarks(page);
    await del.click();
    const confirm = page
      .locator('[role="dialog"] .vx-dialog__footer button', {
        hasText: 'Eliminar',
      })
      .first();
    await confirm.waitFor({ timeout: 10000 });
    await confirm.click();
    const text = await toastText(page);
    note(`Departamentos: Consulta33 confirma «Eliminar» → aviso: «${text}»`);
    await mark(
      page.locator('app-toast').last(),
      'La API lo rechaza (403): el botón no debió ofrecerse',
    );
    await shot(page, 'v06b-consulta-departamentos-eliminar-rechazado');
    await clearMarks(page);
    await dismissToasts(page);
  });

  await step('Categorías', async () => {
    await open(page, base, '/inventory/categories', 'QA-33 Bebidas');
    const row = page.locator('tr', { hasText: 'QA-33 Bebidas' }).first();
    const edit = row.locator('button[aria-label="Editar"]').first();
    const del = row.locator('button[aria-label="Eliminar"]').first();
    note(
      `Categorías: Editar visible: ${await edit.isVisible()}, Eliminar visible: ${await del.isVisible()}`,
    );
    await mark(edit, 'Solo consulta (products:view) y ve «Editar»');
    await mark(del, '…y «Eliminar»');
    await shot(page, 'v06c-consulta-categorias-ve-editar-y-eliminar');
    await clearMarks(page);
  });

  await step('Clientes', async () => {
    await open(page, base, '/contacts/customers', 'QA-33 Colmado La Esquina');
    const row = page
      .locator('tr', { hasText: 'QA-33 Colmado La Esquina' })
      .first();
    const edit = row
      .locator('a[aria-label]')
      .filter({ has: page.locator('lucide-icon') })
      .last();
    const del = row.locator('button.delete').first();
    const editVisible = await edit.isVisible().catch(() => false);
    const delVisible = await del.isVisible().catch(() => false);
    note(
      `Clientes: enlace de editar visible: ${editVisible}, Eliminar visible: ${delVisible}`,
    );
    if (editVisible)
      await mark(edit, 'Solo consulta (customers:view) y ve «Editar»');
    if (delVisible) await markRight(del, '…y «Eliminar»');
    await shot(page, 'v06d-consulta-clientes-ve-editar-y-eliminar');
    await clearMarks(page);
    if (editVisible) {
      await edit.click();
      await page.waitForTimeout(2500);
      const body = (
        await page
          .locator('main, .dv-content-container, body')
          .first()
          .innerText()
      )
        .replace(/\s+/g, ' ')
        .slice(0, 300);
      note(
        `Clientes: Consulta33 pulsa «Editar» → ${page.url().replace(/\/e\/[^/]+/, '/e/<org>')} · «${body.slice(0, 160)}»`,
      );
      await shot(page, 'v06e-consulta-clientes-editar-lleva-a-acceso-denegado');
    }
  });

  await step('Plan de cuentas', async () => {
    await open(page, base, '/accounting/chart-of-accounts');
    await page.waitForTimeout(2000);
    const dels = page.locator('button[aria-label*="liminar"]');
    note(
      `Plan de cuentas: botones de eliminar visibles: ${await dels.count()}`,
    );
    if (await dels.count()) {
      await mark(
        dels.first(),
        'Solo consulta (coa:view) y ve «Eliminar cuenta»',
      );
      await shot(page, 'v06f-consulta-plan-de-cuentas-ve-eliminar');
      await clearMarks(page);
    }
  });

  await step('Tesorería', async () => {
    await open(page, base, '/accounting/treasury');
    await page.waitForTimeout(2500);
    const add = page.locator('a[href*="bank-accounts/new"]').first();
    const visible = await add.isVisible().catch(() => false);
    note(
      `Tesorería: enlace «nueva cuenta bancaria» visible para treasury:view: ${visible}`,
    );
    if (visible) {
      await mark(
        add,
        'Solo consulta (treasury:view) y ve «Nueva cuenta»: pide treasury:manage_accounts',
      );
      await shot(page, 'v06g-consulta-tesoreria-ve-nueva-cuenta');
      await clearMarks(page);
    }
  });

  await step('Permisos gruesos: Ventas', async () => {
    await open(page, base, '/overview');
    await rail(page, 'Ventas');
    const text = (await sidebar(page).innerText()).replace(/\s*\n\s*/g, ' | ');
    note(`Ventas para Consulta33: ${text}`);
    for (const label of [
      'Facturas',
      'Cotizaciones',
      'Tickets de punto de venta',
    ]) {
      const item = sidebarItem(page, label);
      if (await item.count())
        await markRight(
          item,
          label === 'Facturas' ? 'invoices:view' : 'el mismo invoices:view',
          AMBER,
        );
    }
    await shot(page, 'v07a-consulta-un-permiso-abre-tres-documentos');
    await clearMarks(page);
  });

  await step('Permisos gruesos: Contabilidad', async () => {
    await page.setViewportSize({ width: 1500, height: 1400 });
    await rail(page, 'Contabilidad');
    const text = (await sidebar(page).innerText()).replace(/\s*\n\s*/g, ' | ');
    note(`Contabilidad para Consulta33: ${text}`);
    const terms = sidebarItem(page, 'Condiciones de pago');
    if (await terms.count())
      await markRight(
        terms,
        'Se abre con treasury:view (permiso de Tesorería)',
        AMBER,
      );
    await shot(
      page,
      'v07b-consulta-condiciones-de-pago-con-permiso-de-tesoreria',
    );
    await clearMarks(page);
    await page.setViewportSize({ width: 1500, height: 900 });
  });
}

// ── LectorDocs: solo documents:view ────────────────────────────────────────────────────────────
async function lector(browser) {
  const { page, base } = await signIn(browser, READER, 'QaMiembro!2026');
  note('Sesión de «QA LectorDocs» (solo documents:view)');
  await step('Inicio del lector', async () => {
    await open(page, base, '/overview');
    await page.waitForTimeout(2500);
    const railText = (await page.locator('nav.rail').innerText()).replace(
      /\s*\n\s*/g,
      ' | ',
    );
    note(`Módulos que ve el lector: ${railText}`);
    const hero = page.locator('.ov-hero__actions button').first();
    const heroVisible = await hero.isVisible().catch(() => false);
    const tiles =
      (
        await page
          .locator('main')
          .innerText()
          .catch(() => '')
      ).match(
        /Nueva factura|Nueva cotización|Nuevo cliente|Nuevo producto|Ver facturas|Reportes/g,
      ) || [];
    note(
      `Inicio del lector: botón «Nueva factura» visible: ${heroVisible}; accesos rápidos visibles: ${[...new Set(tiles)].join(', ') || 'ninguno'}`,
    );
    if (heroVisible)
      await mark(hero, 'Solo documents:view y ve «Nueva factura»');
    await shot(page, 'v06h-lector-inicio-ve-nueva-factura');
    await clearMarks(page);
    if (heroVisible) {
      await hero.click();
      await page.waitForTimeout(3000);
      const toast = await page
        .locator('app-toast')
        .last()
        .innerText()
        .catch(() => '');
      const main = (await page.locator('body').innerText()).replace(
        /\s+/g,
        ' ',
      );
      const denied =
        /no tienes (permiso|acceso)|acceso denegado|no autorizado/i.exec(main);
      note(
        `Lector pulsa «Nueva factura» → ${page.url().replace(/\/e\/[^/]+/, '/e/<org>')} · aviso: «${toast.replace(/\s+/g, ' ').trim()}» · ${denied ? `pantalla: «${denied[0]}»` : 'sin texto de acceso denegado'}`,
      );
      await shot(page, 'v06i-lector-pulsa-nueva-factura');
    }
  });
  await step('Análisis del lector', async () => {
    await open(page, base, '/overview');
    const analysis = page.locator('nav.rail button[title="Análisis"]');
    if (await analysis.count()) {
      await analysis.click();
      await page.waitForTimeout(900);
      note(
        `Análisis para el lector: ${(await sidebar(page).innerText()).replace(/\s*\n\s*/g, ' | ')}`,
      );
      const dq = sidebarItem(page, 'Calidad de datos');
      if (await dq.count()) {
        await markRight(dq, 'Visible para todos (AUTHENTICATED_ONLY)', AMBER);
        await shot(page, 'v11a-lector-ve-calidad-de-datos');
        await clearMarks(page);
        await dq.click();
        await page.waitForTimeout(3000);
        note(
          `Calidad de datos para el lector: «${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400)}»`,
        );
        await shot(page, 'v11b-lector-abre-calidad-de-datos');
      }
    } else {
      note('El lector no ve el módulo Análisis');
    }
  });
}

// ── Propietario: dónde vive cada responsabilidad ──────────────────────────────────────────────
async function settingsSection(page, base, id, heading) {
  await page.goto(`${base}#settings/${id}`);
  const dialog = page.locator('[role="dialog"]').first();
  await dialog.waitFor({ timeout: 30000 });
  if (heading)
    await dialog.getByText(heading).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  return dialog;
}

async function propietario(browser) {
  const { page, base } = await signIn(browser, OWNER, 'QaVerificador!2026');
  note('Sesión del propietario de QA-DOCS33 (todos los permisos)');

  await step('Plantillas: repositorio', async () => {
    await open(
      page,
      base,
      '/documents/repository',
      'QA-33 membrete de factura.pdf',
    );
    await page.getByRole('tab', { name: 'Plantillas' }).click();
    await page
      .getByText('QA-33 modelo de cotización.pdf')
      .first()
      .waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    const tab = page.getByRole('tab', { name: 'Plantillas' });
    await mark(tab, '«Plantillas» dentro del repositorio de archivos');
    const invoiceRow = page
      .locator('tr', { hasText: 'QA-33 membrete de factura.pdf' })
      .first();
    const quoteRow = page
      .locator('tr', { hasText: 'QA-33 modelo de cotización.pdf' })
      .first();
    if (await invoiceRow.count())
      await mark(
        invoiceRow,
        'Etiquetado «Factura»: ninguna factura lo usa al imprimir',
      );
    if (await quoteRow.count())
      await mark(quoteRow, 'Etiquetado «Cotización»: tampoco', AMBER);
    note(
      `Repositorio › Plantillas: filas de factura ${await invoiceRow.count()}, de cotización ${await quoteRow.count()}`,
    );
    await shot(page, 'v01a-plantillas-en-el-repositorio');
    await clearMarks(page);
  });

  await step('Plantillas: marca de la empresa', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'branding',
      'Marca de la empresa',
    );
    const text = (await dialog.innerText()).replace(/\s+/g, ' ');
    note(
      `Ajustes › Marca de la empresa: «${text.slice(text.indexOf('Marca de la empresa'), text.indexOf('Marca de la empresa') + 260)}»`,
    );
    const item = dialog
      .locator('nav, aside')
      .getByText('Marca de la empresa', { exact: true })
      .first();
    if (await item.count())
      await mark(item, 'El logo de la factura impresa se sube aquí…', RED);
    const logo = dialog.getByText(/logo/i).nth(1);
    if (await logo.count())
      await mark(
        logo,
        '…pero la sección habla de la apariencia de la aplicación',
        AMBER,
      );
    await shot(page, 'v01b-el-logo-de-la-factura-vive-en-marca');
    await clearMarks(page);
  });

  await step('Plantillas: perfil de la empresa', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'profile',
      'Perfil de la empresa',
    );
    const desc = dialog.getByText(/aparecen en los documentos/).first();
    if (await desc.count())
      await mark(
        desc,
        'Los datos del encabezado de cada documento se editan aquí; una factura emitida se reimprime con los nuevos (H-03)',
      );
    note(
      `Ajustes › Perfil de la empresa: descripción con «aparecen en los documentos»: ${await desc.count()}`,
    );
    await shot(page, 'v01c-los-datos-del-documento-viven-en-perfil');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Mi trabajo', async () => {
    await open(page, base, '/overview');
    await rail(page, 'Mi trabajo');
    await markRight(
      sidebarItem(page, 'Aprobaciones'),
      'Bandeja de aprobaciones',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Mis tareas'),
      'Otra bandeja: la tarea de aprobación de un flujo sale en las dos',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Todos los documentos'),
      'El archivo de toda la empresa, en el espacio personal',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Flujos de trabajo'),
      'Diseñar procesos (administración) en «Mi trabajo»',
    );
    await markRight(
      sidebarItem(page, 'Ejecuciones'),
      'Supervisar procesos (administración)',
    );
    await shot(page, 'v02a-mi-trabajo-mezcla-bandeja-y-administracion');
    await clearMarks(page);
  });

  await step('RR.HH.: Mis volantes', async () => {
    await rail(page, 'RR.HH. y nómina');
    const mine = sidebarItem(page, 'Mis volantes');
    note(`RR.HH.: «Mis volantes» para el propietario: ${await mine.count()}`);
    if (await mine.count())
      await markRight(
        mine,
        'Lo personal de cada empleado, dentro del módulo de administración de RR.HH.',
      );
    await shot(page, 'v02b-mis-volantes-dentro-de-rrhh');
    await clearMarks(page);
  });

  await step('Aprobaciones: política en Ajustes', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'approvals',
      'Aprobaciones',
    );
    const item = dialog.getByText('Aprobaciones', { exact: true }).first();
    await mark(
      item,
      'Ajustes › Operaciones › Aprobaciones: quién aprueba qué y desde qué importe',
    );
    note(
      `Ajustes › Aprobaciones: «${(await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 300)}»`,
    );
    await shot(page, 'v03a-aprobaciones-politica-en-ajustes');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Aprobaciones: diseñador de flujos', async () => {
    await open(page, base, '/workflows');
    await page.waitForTimeout(2000);
    const heading = page
      .locator('h1, h2')
      .filter({ hasText: /Flujos de trabajo/ })
      .first();
    if (await heading.count())
      await mark(
        heading,
        'Mi trabajo › Flujos de trabajo: otro lugar para definir aprobaciones (nodo «Aprobación»)',
      );
    await shot(page, 'v03b-flujos-de-trabajo-en-mi-trabajo');
    await clearMarks(page);
  });

  await step('Contabilidad: barra completa', async () => {
    await page.setViewportSize({ width: 1500, height: 2350 });
    await open(page, base, '/overview');
    await rail(page, 'Contabilidad');
    const items = await sidebar(page)
      .locator('a, button')
      .filter({ hasNotText: /^$/ })
      .count();
    note(`Contabilidad: enlaces en la barra lateral: ${items}`);
    await markRight(
      sidebarItem(page, 'Ejecutar depreciación'),
      'Una acción, no un documento',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Cierre — anual'),
      'Etiqueta con «—»; el cierre del período va aparte',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Ajustes de auditoría'),
      'Se abre con audit:view_trail (permiso de la pista)',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Plan de cuentas'),
      'La pestaña dice «Catálogo de cuentas»',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'Conciliación registro↔mayor'),
      'Símbolo «↔» en una etiqueta',
      AMBER,
    );
    for (const label of ['Impuestos', 'Monedas', 'Tipos de cambio']) {
      await markRight(
        sidebarItem(page, label),
        'También en Ajustes › Contabilidad e impuestos',
      );
    }
    await markRight(
      sidebarItem(page, 'Condiciones de pago'),
      'De Ventas y Compras; permiso de Tesorería; la pestaña dice «Términos de pago»',
    );
    await shot(page, 'v08a-contabilidad-35-entradas-en-una-barra');
    await clearMarks(page);
    await page.setViewportSize({ width: 1500, height: 900 });
  });

  await step('Ajustes: contabilidad e impuestos', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'accounting-policies',
      'Políticas contables',
    );
    for (const [label, text] of [
      [
        'Políticas contables',
        'Moneda de los libros y tipos de cambio: también en Contabilidad › Monedas y Tipos de cambio',
      ],
      [
        'Comprobantes fiscales',
        'Impuestos de la autoridad aquí; las tasas en Contabilidad › Impuestos',
      ],
      [
        'Numeración de documentos',
        'Numeración aquí; los diarios en Contabilidad › Diarios',
      ],
    ]) {
      const item = dialog.getByText(label, { exact: true }).first();
      if (await item.count()) await markRight(item, text);
    }
    const body = (await dialog.innerText()).replace(/\s+/g, ' ');
    const m = /tipos? de cambio[^.]{0,120}/i.exec(body);
    note(
      `Ajustes › Políticas contables menciona tipos de cambio: ${m ? `«${m[0]}»` : 'no'}`,
    );
    await shot(page, 'v04a-configuracion-contable-en-dos-sitios');
    await clearMarks(page);
  });

  await step('Ajustes: operaciones', async () => {
    const dialog = await settingsSection(page, base, 'collections', 'Cobranza');
    for (const [label, text] of [
      ['Cobranza', 'La cobranza se trabaja en Ventas › Cobranza'],
      [
        'Etiquetas de balanza',
        'La balanza es de la caja (Ventas › Punto de venta)',
      ],
    ]) {
      const item = dialog.getByText(label, { exact: true }).first();
      if (await item.count()) await markRight(item, text, AMBER);
    }
    await shot(page, 'v04b-operaciones-configuradas-lejos-de-su-modulo');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Ajustes: usuarios y acceso', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'integrations',
      'Integraciones',
    );
    const nav = dialog.getByText('Usuarios y acceso', { exact: false }).first();
    if (await nav.count()) await nav.scrollIntoViewIfNeeded();
    for (const label of [
      'Integraciones',
      'Inteligencia artificial',
      'Extensiones',
    ]) {
      const item = dialog.getByText(label, { exact: true }).first();
      if (await item.count())
        await markRight(item, 'No es «usuarios ni acceso»');
    }
    const audit = dialog
      .getByText('Pista de auditoría', { exact: true })
      .first();
    if (await audit.count())
      await markRight(
        audit,
        'La misma pantalla que «Política de seguridad»',
        AMBER,
      );
    await shot(
      page,
      'v05a-usuarios-y-acceso-con-integraciones-ia-y-extensiones',
    );
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Nombres: plan de cuentas', async () => {
    await open(page, base, '/overview');
    await rail(page, 'Contabilidad');
    await sidebarItem(page, 'Plan de cuentas').click();
    await page.waitForTimeout(2500);
    await markRight(
      sidebarItem(page, 'Plan de cuentas'),
      'Menú: «Plan de cuentas»',
    );
    const tab = page
      .locator('.dv-tab, [role="tab"]')
      .filter({ hasText: 'Catálogo de cuentas' })
      .first();
    if (await tab.count()) await mark(tab, 'Pestaña: «Catálogo de cuentas»');
    note(
      `Plan de cuentas → pestaña «Catálogo de cuentas»: ${await tab.count()}`,
    );
    await shot(page, 'v09a-menu-plan-de-cuentas-pestana-catalogo');
    await clearMarks(page);
  });

  await step('Nombres: formas de pago y tablero', async () => {
    await rail(page, 'Tesorería');
    await sidebarItem(page, 'Formas de pago').click();
    await page.waitForTimeout(2000);
    await sidebarItem(page, 'Tablero').click();
    await page.waitForTimeout(2500);
    await markRight(
      sidebarItem(page, 'Formas de pago'),
      'Menú: «Formas de pago»',
    );
    await markRight(
      sidebarItem(page, 'Tablero'),
      'Menú: «Tablero», en el grupo «Bandeja»',
    );
    const t1 = page
      .locator('.dv-tab, [role="tab"]')
      .filter({ hasText: 'Métodos de pago' })
      .first();
    const t2 = page
      .locator('.dv-tab, [role="tab"]')
      .filter({ hasText: /^\s*Tesorería\s*$/ })
      .first();
    if (await t1.count()) await mark(t1, 'Pestaña: «Métodos de pago»');
    if (await t2.count()) await mark(t2, 'Pestaña: «Tesorería»', AMBER);
    note(
      `Tesorería: pestaña «Métodos de pago» ${await t1.count()}, pestaña «Tesorería» ${await t2.count()}; URL ${page.url().replace(/\/e\/[^/]+/, '/e/<org>')}`,
    );
    await shot(page, 'v09b-menu-formas-de-pago-pestana-metodos');
    await clearMarks(page);
  });

  await step('Grupos: inventario', async () => {
    await rail(page, 'Inventario');
    for (const label of ['Reservas de existencias', 'Lotes y series']) {
      await markRight(
        sidebarItem(page, label),
        'Registros de trabajo bajo «Análisis»',
        AMBER,
      );
    }
    await shot(page, 'v10a-inventario-registros-bajo-analisis');
    await clearMarks(page);
  });

  await step('Grupos: análisis', async () => {
    await rail(page, 'Análisis');
    await markRight(
      sidebarItem(page, 'Calidad de datos'),
      'Decidir duplicados es mantener datos maestros, no analizar',
      AMBER,
    );
    await markRight(
      sidebarItem(page, 'DataSheets'),
      'En inglés; la pestaña dice «Hojas de datos»',
    );
    await shot(page, 'v10b-analisis-calidad-de-datos-y-datasheets');
    await clearMarks(page);
  });

  await step('Usuarios: Archivados', async () => {
    const dialog = await settingsSection(page, base, 'users', 'Usuarios');
    await dialog
      .locator('button.view-toggle', { hasText: 'Archivado' })
      .first()
      .click();
    await page.waitForTimeout(1500);
    const rows = await dialog.locator('tbody tr').count();
    const body = (await dialog.innerText()).replace(/\s+/g, ' ');
    note(
      `Usuarios › filtro «Archivado»: filas ${rows}; «${body.slice(body.indexOf('Archivado'), body.indexOf('Archivado') + 160)}»`,
    );
    await mark(
      dialog.locator('button.view-toggle', { hasText: 'Archivado' }).first(),
      'Ningún flujo archiva a una persona: este filtro nunca encuentra a nadie',
    );
    await shot(page, 'v13a-usuarios-filtro-archivado-siempre-vacio');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Inicio', async () => {
    await open(page, base, '/overview');
    await page.waitForTimeout(1500);
    const hero = page.locator('.ov-hero__actions button').first();
    const tile = page.getByText('Nueva factura', { exact: true }).nth(1);
    await mark(hero, 'Nueva factura', AMBER);
    if (await tile.count()) await mark(tile, 'Nueva factura, otra vez', AMBER);
    await shot(page, 'v12a-inicio-la-misma-accion-dos-veces');
    await clearMarks(page);
  });
}

// ── Propietario, segunda pasada: marcas exactas y lo que quedaba fuera de cuadro ───────────────
async function settingsGroup(page, groupId) {
  const header = page.locator(`#settings-group-${groupId}`);
  await header.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
}
const settingsItem = (page, label) =>
  page
    .locator('aside.sm-sidebar .nav-link__label')
    .filter({
      hasText: new RegExp(
        `^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
      ),
    })
    .first();

async function propietario2(browser) {
  const { page, base } = await signIn(browser, OWNER, 'QaVerificador!2026');
  note('Sesión del propietario (segunda pasada)');

  await step('Plantillas: repositorio (marcas exactas)', async () => {
    await open(
      page,
      base,
      '/documents/repository',
      'QA-33 membrete de factura.pdf',
    );
    await page.getByRole('tab', { name: 'Plantillas' }).click();
    await page
      .getByText('QA-33 modelo de cotización.pdf')
      .first()
      .waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await mark(
      page.getByRole('tab', { name: 'Plantillas' }),
      '«Plantillas»: una vista del repositorio de archivos',
    );
    const uploadAs = page
      .locator('select')
      .filter({ has: page.locator('option', { hasText: 'Factura' }) })
      .last();
    if (await uploadAs.count())
      await mark(uploadAs, '«Subir como: Factura»', AMBER);
    const invoiceType = page
      .locator('tr', { hasText: 'QA-33 membrete de factura.pdf' })
      .locator('select')
      .first();
    const quoteType = page
      .locator('tr', { hasText: 'QA-33 modelo de cotización.pdf' })
      .locator('select')
      .first();
    await mark(invoiceType, 'Tipo «Factura»: ninguna factura impresa lo usa');
    await mark(quoteType, 'Tipo «Cotización»: tampoco');
    await shot(page, 'v01a-plantillas-en-el-repositorio');
    await clearMarks(page);
  });

  await step('Plantillas: marca de la empresa (marcas exactas)', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'branding',
      'Marca de la empresa',
    );
    await mark(
      dialog
        .getByText('Aparece en la barra y en los documentos', { exact: false })
        .first(),
      'Un solo logo para la aplicación y para las facturas',
      AMBER,
    );
    await mark(
      dialog.getByText('Vista previa en vivo').first(),
      'La vista previa es de la aplicación: no hay dónde ver cómo sale la factura',
    );
    await mark(
      dialog.getByText('Color de acento').first(),
      'Color: solo la aplicación; la factura usa colores fijos',
      AMBER,
    );
    const font = dialog.getByText('Tipografía y forma').first();
    if (await font.count())
      await mark(font, 'Tipografía: tampoco llega a la factura', AMBER);
    await shot(page, 'v01b-el-logo-de-la-factura-vive-en-marca');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Aprobaciones: la pantalla lo reconoce', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'approvals',
      'Aprobaciones',
    );
    await settingsGroup(page, 'operations');
    await markRight(
      settingsItem(page, 'Aprobaciones'),
      'Ajustes › Operaciones',
      AMBER,
    );
    await mark(
      dialog.getByText('Ambos conviven', { exact: false }).first(),
      'Dos motores que se suman: evitar la doble aprobación queda en manos de quien configura',
    );
    await mark(
      dialog.getByText('siguen sus propias reglas', { exact: false }).first(),
      'Y un tercer juego de reglas: el de Compras',
      AMBER,
    );
    await shot(page, 'v03a-aprobaciones-politica-en-ajustes');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Aprobaciones: plantillas del diseñador', async () => {
    await open(page, base, '/workflows');
    await page.waitForTimeout(2000);
    await mark(
      page
        .locator('h1, h2')
        .filter({ hasText: /Flujos de trabajo/ })
        .first(),
      'Mi trabajo › Configuración › Flujos de trabajo',
    );
    const hint = page
      .getByText('aprobación de compras', { exact: false })
      .first();
    if (await hint.count())
      await mark(
        hint,
        'Propone aprobar compras y facturas: lo mismo que Ajustes › Aprobaciones',
        AMBER,
      );
    await shot(page, 'v03b-flujos-de-trabajo-en-mi-trabajo');
    await clearMarks(page);
  });

  await step('Ajustes: contabilidad e impuestos (barra visible)', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'accounting-policies',
      'Políticas contables',
    );
    await settingsGroup(page, 'accounting');
    await markRight(
      settingsItem(page, 'Políticas contables'),
      'Moneda y tipos de cambio (y el plazo de pago de ventas y compras)',
    );
    await markRight(
      settingsItem(page, 'Comprobantes fiscales'),
      'Impuestos ante la autoridad',
      AMBER,
    );
    await markRight(
      settingsItem(page, 'Numeración de documentos'),
      'Numeración interna',
      AMBER,
    );
    await mark(
      dialog.getByText('Moneda y tipos de cambio').first(),
      'Contabilidad › Configuración tiene también «Monedas» y «Tipos de cambio»',
    );
    await mark(
      dialog
        .getByText('Plazo de pago predeterminado', { exact: false })
        .first(),
      'De Ventas y Compras; sus «Condiciones de pago» están en Contabilidad',
      AMBER,
    );
    await shot(page, 'v04a-configuracion-contable-en-dos-sitios');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Ajustes: operaciones (barra visible)', async () => {
    await settingsSection(page, base, 'collections', 'Cobranza');
    await settingsGroup(page, 'operations');
    await markRight(
      settingsItem(page, 'Cobranza'),
      'La cobranza se trabaja en Ventas › Cobranza',
      AMBER,
    );
    await markRight(
      settingsItem(page, 'Etiquetas de balanza'),
      'La balanza es de la caja (Ventas › Punto de venta)',
      AMBER,
    );
    await markRight(
      settingsItem(page, 'Aprobaciones'),
      'Y la bandeja está en Mi trabajo',
      AMBER,
    );
    await shot(page, 'v04b-operaciones-configuradas-lejos-de-su-modulo');
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Ajustes: usuarios y acceso (barra visible)', async () => {
    const dialog = await settingsSection(
      page,
      base,
      'integrations',
      'Integraciones',
    );
    await settingsGroup(page, 'admin');
    for (const label of [
      'Integraciones',
      'Inteligencia artificial',
      'Extensiones',
    ]) {
      await markRight(settingsItem(page, label), 'No es «usuarios ni acceso»');
    }
    await markRight(
      settingsItem(page, 'Pista de auditoría'),
      'La misma pantalla que «Política de seguridad»',
      AMBER,
    );
    for (const card of [
      'Extensiones',
      'Facturación electrónica',
      'Importación y exportación',
    ]) {
      const c = dialog
        .locator('.sm-content')
        .getByText(card, { exact: true })
        .first();
      if (await c.count())
        await mark(
          c,
          card === 'Extensiones'
            ? 'Repite una sección hermana'
            : card === 'Facturación electrónica'
              ? 'Vive en Contabilidad e impuestos'
              : 'Sin entrada en ningún menú',
          AMBER,
        );
    }
    await shot(
      page,
      'v05a-usuarios-y-acceso-con-integraciones-ia-y-extensiones',
    );
    await clearMarks(page);
    await page.keyboard.press('Escape');
  });

  await step('Nombres: formas de pago', async () => {
    await open(page, base, '/overview');
    await rail(page, 'Tesorería');
    await sidebarItem(page, 'Formas de pago').dblclick();
    await page.waitForTimeout(2500);
    await markRight(
      sidebarItem(page, 'Formas de pago'),
      'Menú: «Formas de pago»',
    );
    const tab = page
      .locator('.dv-tab')
      .filter({ hasText: 'Métodos de pago' })
      .first();
    if (await tab.count()) await mark(tab, 'Pestaña: «Métodos de pago»');
    const heading = page.locator('h1').filter({ hasText: /pago/i }).first();
    if (await heading.count())
      await mark(
        heading,
        `Título: «${(await heading.innerText()).trim()}»`,
        AMBER,
      );
    note(
      `Formas de pago → pestaña «Métodos de pago»: ${await tab.count()}; título: ${(await heading.count()) ? (await heading.innerText()).trim() : '—'}`,
    );
    await shot(page, 'v09b-menu-formas-de-pago-pestana-metodos');
    await clearMarks(page);
  });

  await step('Nombres: tablero de tesorería', async () => {
    await sidebarItem(page, 'Tablero').dblclick();
    await page.waitForTimeout(2500);
    await markRight(
      sidebarItem(page, 'Tablero'),
      'Menú: «Tablero» (en «Bandeja»)',
    );
    const tab = page
      .locator('.dv-tab')
      .filter({ hasText: /^\s*Tesorería\s*$/ })
      .first();
    if (await tab.count()) await mark(tab, 'Pestaña: «Tesorería»');
    const heading = page
      .locator('h1')
      .filter({ hasText: 'Posición de efectivo' })
      .first();
    if (await heading.count())
      await mark(heading, 'Título: «Posición de efectivo»', AMBER);
    note(
      `Tablero → pestaña «Tesorería» ${await tab.count()}, título «Posición de efectivo» ${await heading.count()}`,
    );
    await shot(page, 'v09c-tablero-tres-nombres');
    await clearMarks(page);
  });
}

module.exports = {
  signIn,
  open,
  rail,
  sidebar,
  sidebarItem,
  groupTitle,
  mark,
  markRight,
  clearMarks,
  toastText,
  dismissToasts,
  step,
  shot,
  note,
  flow,
  RED,
  GREEN,
  AMBER,
  SHOTS,
  V,
  OWNER,
};

if (require.main === module) {
  (async () => {
    const browser = await chromium.launch();
    try {
      if (mode === 'consulta') await consulta(browser);
      if (mode === 'lector') await lector(browser);
      if (mode === 'propietario') await propietario(browser);
      if (mode === 'propietario2') await propietario2(browser);
    } finally {
      fs.writeFileSync(`${V}/flujo-${mode}.txt`, flow.join('\n') + '\n');
      await browser.close();
    }
  })();
}
