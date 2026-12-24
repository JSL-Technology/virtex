const base = 'http://localhost:4200/e/virtex-dev/invoices/';
async function ensureLogin() {
  await p.goto(base.replace(/invoices\/$/, 'invoices'), { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  if (p.url().includes('/auth/login')) {
    await p.getByLabel('Correo electrónico').fill('dev@virtex.local');
    await p.getByLabel('Contraseña', { exact: true }).fill(process.env.QA_SEED_PASSWORD);
    await p.getByText('Mantener la sesión iniciada').click();
    await p.getByRole('button', { name: 'Iniciar sesión' }).click();
    await p.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 30000 }).catch(() => {});
    await p.waitForLoadState('networkidle');
    console.log('LOGGED IN', p.url());
  } else console.log('SESSION OK', p.url());
}
await ensureLogin();
const targets = [
  ['r65-e31-rechazado-panel', '9578b6d6-f66e-48d0-abeb-e211d0617e98'],
  ['r73-e31-contingencia-aceptado-panel', 'bdb3965f-599e-4002-8aa6-700e373b8635'],
  ['r74-nc2-aceptada-panel', '1ee5c4b8-c030-4cab-9a01-579da351a39d'],
  ['r62-e46-mensajes-panel', 'cf8df904-724a-4f36-a376-d729b2f14e43'],
];
for (const [name, id] of targets) {
  await p.goto(base + id, { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  const h = p.getByText('Documento electrónico (DGII e-CF)').first();
  if (await h.count()) {
    await h.scrollIntoViewIfNeeded();
    await p.waitForTimeout(400);
    await p.evaluate(() => { const el = [...document.querySelectorAll('h1,h2,h3,h4,div,span')].find(e => e.textContent.trim() === 'Documento electrónico (DGII e-CF)'); if (el) { el.scrollIntoView({ block: 'start' }); } });
    await p.waitForTimeout(300);
    // leave a little room above the panel title, under the sticky header
    await p.mouse.wheel(0, -120);
    await p.waitForTimeout(600);
  } else console.log('NO PANEL', name);
  const t = await p.locator('#main-content').innerText();
  const i = t.indexOf('Documento electrónico');
  console.log('==', name, p.url());
  console.log(t.slice(0, 120).replace(/\n+/g, ' | '));
  console.log(t.slice(i, i + 1200));
  await shot(p, name);
}
