/**
 * Una sesión de navegador por persona QA, reutilizable: el inicio de sesión está limitado por intentos
 * (como debe ser), así que se entra una vez y se guarda el estado en `$AUDITORIA_DIR/visual/sesiones`, nunca en el
 * repositorio. `openAs(browser, email, options)` devuelve { context, page, base }.
 *
 * Dos navegadores no pueden vivir de la misma copia: al renovarse la sesión en uno, el servidor toma al otro
 * por una copia robada y la anula. El segundo navegador de una persona se abre con `own: true`, que entra de
 * nuevo y no guarda nada; varias pestañas a la vez salen de un mismo contexto.
 */
const fs = require('fs');
const path = require('path');
const DIR =
  process.env.QA_SESSIONS || path.join(require('./comun').DIR, 'sesiones');

/** Varias pestañas de la misma persona entran de una en una: la primera renueva la sesión y las demás la reutilizan. */
const turns = new Map();
function openAs(browser, email, options) {
  const turn = (turns.get(email) ?? Promise.resolve()).then(() =>
    enter(browser, email, options),
  );
  turns.set(
    email,
    turn.catch(() => {}),
  );
  return turn;
}

async function enter(
  browser,
  email,
  {
    password = process.env.QA_PASSWORD || 'QaMiembro!2026',
    own = false,
    ...options
  } = {},
) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(
    DIR,
    `${Buffer.from(email).toString('hex').slice(0, 40)}.json`,
  );
  const settings = {
    viewport: { width: 1500, height: 900 },
    locale: 'es-DO',
    ...options,
  };
  if (!own && fs.existsSync(file)) {
    const { base, state } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const context = await browser.newContext({
      ...settings,
      storageState: state,
    });
    const page = await context.newPage();
    await page.goto(`${base}/overview`);
    const inside = await page
      .waitForSelector('nav.rail', { timeout: 20000 })
      .then(
        () => true,
        () => false,
      );
    if (inside && !/\/auth\//.test(page.url()))
      return { context, page, base, save: () => save(context, base, file) };
    await context.close();
    fs.rmSync(file);
  }
  const context = await browser.newContext(settings);
  const page = await context.newPage();
  await page.goto('http://localhost:4200/es/auth/login');
  await page.locator('input[autocomplete="username"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  const [answer] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/auth/login') && r.request().method() === 'POST',
      { timeout: 30000 },
    ),
    page.locator('button[type="submit"]').first().click(),
  ]);
  if (answer.status() >= 400)
    throw new Error(
      `inicio de sesión → HTTP ${answer.status()}${answer.status() === 429 ? ' (límite de intentos)' : ''}`,
    );
  await page.waitForURL(/\/e\//, { timeout: 30000 });
  const base = page.url().replace(/(\/e\/[^/#?]+).*/, '$1');
  await page.waitForSelector('nav.rail', { timeout: 30000 });
  if (own) return { context, page, base, save: async () => {} };
  await save(context, base, file);
  return { context, page, base, save: () => save(context, base, file) };
}
async function save(context, base, file) {
  fs.writeFileSync(
    file,
    JSON.stringify({ base, state: await context.storageState() }),
    { mode: 0o600 },
  );
}
module.exports = { openAs };
