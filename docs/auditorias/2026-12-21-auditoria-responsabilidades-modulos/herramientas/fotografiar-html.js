/**
 * Fotografía cada página HTML de un directorio (página completa, 2x) en otro directorio.
 * Uso: node fotografiar-html.js <dir-html> <dir-png>
 * La ventana es baja a propósito: así la foto mide lo que mide la página, sin un hueco vacío al final.
 * Las páginas son locales: cualquier petición que no sea file:// se bloquea.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [source, target] = process.argv.slice(2).map((dir) => path.resolve(dir));
fs.mkdirSync(target, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1488, height: 200 }, deviceScaleFactor: 2 });
  for (const name of fs.readdirSync(source).filter((file) => file.endsWith('.html')).sort()) {
    const page = await context.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith('file://') ? route.continue() : route.abort()));
    await page.goto(`file://${path.join(source, name)}`);
    await page.waitForTimeout(250);
    const out = path.join(target, name.replace(/\.html$/, '.png'));
    await page.screenshot({ path: out, fullPage: true });
    console.log(out);
    await page.close();
  }
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
