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
  ['r77-e46-con-identificador-panel', '08795a87-41a8-426d-9683-c843e28d9c0c'],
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
