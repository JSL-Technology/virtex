/**
 * Las funciones del plan que la sesión declara, recién entrado y pasado un minuto (caduca la caché de 60 s).
 *   QA_PASSWORD=… node funciones_del_plan.js <correo> <carpeta de capturas> <antes|despues>
 * Fotografía el mismo menú de Tesorería en los dos momentos. Solo mira.
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const [email, dir, tag] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1180, height: 620 },
    deviceScaleFactor: 2,
    locale: 'es-DO',
  });
  const page = await context.newPage();
  await page.goto('http://localhost:4200/es/auth/login');
  await page.locator('input[autocomplete="username"]').fill(email);
  await page
    .locator('input[autocomplete="current-password"]')
    .fill(process.env.QA_PASSWORD);
  const [answer] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes('/auth/login') && r.request().method() === 'POST',
      { timeout: 30000 },
    ),
    page.locator('button[type="submit"]').first().click(),
  ]);
  if (answer.status() >= 400) {
    console.error(`inicio de sesión → HTTP ${answer.status()}`);
    process.exit(2);
  }
  await page.waitForURL(/\/e\//, { timeout: 30000 });
  const base = page.url().replace(/(\/e\/[^/#?]+).*/, '$1');
  const read = async (when, name) => {
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) =>
          /\/auth\/session/.test(r.url()) && r.request().method() === 'GET',
        { timeout: 20000 },
      ),
      page.goto(`${base}/overview`),
    ]);
    const features = (await res.json()).user?.organization?.features ?? null;
    await page.waitForSelector('nav.rail');
    await page.waitForTimeout(1200);
    await page.locator('nav.rail button[title="Tesorería"]').click();
    await page.waitForTimeout(500);
    const menu = (
      await page.locator('nav.sidebar a.menu-item').allInnerTexts()
    ).map((t) => t.trim());
    const copilot = await page
      .locator('header button')
      .evaluateAll((l) =>
        l.some((b) =>
          /copilot/i.test(`${b.getAttribute('aria-label')} ${b.title}`),
        ),
      );
    await page.screenshot({ path: path.join(dir, `${name}.png`) });
    console.log(
      `${when}: funciones del plan en la sesión: ${features?.length ?? '—'} [${(features ?? []).join(', ')}]`,
    );
    console.log(
      `   menú de Tesorería: ${menu.join(' · ')} · copiloto en la barra: ${copilot ? 'sí' : 'no'}`,
    );
    return { cuando: when, funciones: features, menu, copiloto: copilot };
  };
  const out = [await read('recién entrado', `v25-${tag}-1`)];
  await page.goto('about:blank'); // que nada de la pantalla refresque la caché mientras se espera
  await new Promise((r) => setTimeout(r, 63000));
  out.push(await read('63 s después, al recargar', `v25-${tag}-2`));
  fs.writeFileSync(
    path.join(dir, `v25-${tag}.json`),
    JSON.stringify(out, null, 1),
  );
  await browser.close();
})();
