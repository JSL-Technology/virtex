const { open, shot, close } = require('./lib.cjs');
(async () => {
  const s = await open({ fresh: true });
  const p = s.page;
  await p.goto('http://localhost:4200/es/auth/login', { waitUntil: 'networkidle' });
  await p.getByLabel('Correo electrónico').fill('dev@virtex.local');
  await p.getByLabel('Contraseña', { exact: true }).fill(process.env.QA_SEED_PASSWORD);
  await p.getByText('Mantener la sesión iniciada').click();
  const t = Date.now();
  await p.getByRole('button', { name: 'Iniciar sesión' }).click();
  await p.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 30000 }).catch(() => {});
  await p.waitForLoadState('networkidle');
  console.log('url', p.url(), 'ms', Date.now() - t);
  await p.waitForTimeout(1500);
  await shot(p, '02-tras-login');
  await close(s, 's02');
})();
