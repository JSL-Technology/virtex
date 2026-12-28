/**
 * Auditoría #33 — los dos avisos de cobro del buzón de desarrollo, lado a lado, con la frase
 * del cuerpo señalada y el registro de la ejecución debajo.
 */
const { chromium } = require('playwright');
const fs = require('fs');

const DIR = process.env.AUDITORIA_DIR || require('path').join(require('os').tmpdir(), 'auditoria-33');
const SHOTS = `${DIR}/shots`;

(async () => {
  const browser = await chromium.launch();
  const mail = await browser.newContext({ viewport: { width: 680, height: 900 }, deviceScaleFactor: 2 });
  for (const [file, label] of [
    ['correo-aviso-antes.html', 'Antes de imprimir una factura'],
    ['correo-aviso-despues.html', 'Después de imprimir una factura: {{amount}} sin sustituir'],
  ]) {
    const page = await mail.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith('file://') ? route.continue() : route.abort()));
    await page.goto(`file://${DIR}/${file}`);
    await page.waitForTimeout(400);
    const sentence = page.getByText(/El cobro de/).first();
    await sentence.evaluate((el, text) => {
      el.style.outline = '3px solid #d92d20';
      el.style.outlineOffset = '3px';
      const tag = document.createElement('div');
      tag.textContent = text;
      Object.assign(tag.style, { background: '#d92d20', color: '#fff', font: '600 12px/1.3 system-ui, sans-serif', padding: '3px 8px', borderRadius: '4px', display: 'inline-block', marginBottom: '6px' });
      el.parentElement.insertBefore(tag, el);
    }, label);
    await page.screenshot({ path: `${SHOTS}/${file.replace('.html', '.png')}`, fullPage: true });
    await page.close();
  }
  await mail.close();

  const flow = fs.readFileSync(`${DIR}/handlebars-vivo-flow.txt`, 'utf8').replace(/&nbsp;/g, ' ');
  const escape = (text) => text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
  const side = (file, title) => `<figure><figcaption>${title}</figcaption><div class="crop"><img src="file://${SHOTS}/${file}" alt=""></div></figure>`;
  fs.writeFileSync(`${DIR}/correo-comparacion.html`, `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
    body { margin: 0; padding: 24px; font: 14px/1.45 system-ui, sans-serif; background: #f4f5f8; color: #101828; }
    h1 { font-size: 18px; margin: 0 0 4px; } p.lead { margin: 0 0 16px; color: #475467; max-width: 1350px; }
    .row { display: flex; gap: 20px; } figure { margin: 0; flex: 1; background: #fff; border: 1px solid #d0d5dd; border-radius: 8px; padding: 12px; }
    figcaption { font-weight: 600; margin-bottom: 8px; } .crop { max-height: 760px; overflow: hidden; border: 1px solid #eaecf0; }
    .crop img { width: 100%; display: block; } pre { background: #101828; color: #e4e7ec; padding: 12px; border-radius: 8px; font-size: 12px; white-space: pre-wrap; margin-top: 16px; }
  </style></head><body>
    <h1>El mismo aviso «No pudimos cobrar tu suscripción», enviado dos veces por la aplicación completa (AppModule, como main.ts)</h1>
    <p class="lead">Entre uno y otro solo se imprimió una factura en el mismo proceso. La impresión registra su propio helper <code>t</code> en la instancia global de Handlebars y sustituye el del correo, que pasaba los parámetros: desde entonces, todo aviso que dependa de parámetros sale con el marcador sin sustituir. Correos guardados en el buzón de desarrollo; destinatario QA en example.test.</p>
    <div class="row">${side('correo-aviso-antes.png', 'Correo 1: proceso sin facturas impresas')}${side('correo-aviso-despues.png', 'Correo 2: el mismo evento tras GET /api/v1/invoices/:id/print')}</div>
    <pre>${escape(flow)}</pre>
  </body></html>`);
  const compare = await browser.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2 });
  const page = await compare.newPage();
  await page.goto(`file://${DIR}/correo-comparacion.html`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/10-correo-aviso-antes-y-despues.png`, fullPage: true });
  await compare.close();
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
