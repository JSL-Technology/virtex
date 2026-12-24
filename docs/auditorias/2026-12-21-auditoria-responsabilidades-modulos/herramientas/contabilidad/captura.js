/** Base de las capturas de Contabilidad: abre la sesión de una persona QA y ejecuta cada toma; si una falla, sigue con las demás.
 * El primer argumento, opcional, elige las tomas cuyo nombre contiene alguno de los textos dados: «c41d,c42». */
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const fs = require('fs');
const { openAs } = require('./sesion');
const M = require('./marcas');
const DIR = path.join(
  process.env.AUDITORIA_DIR || path.join(os.tmpdir(), 'auditoria-33'),
  'contabilidad',
);
const emp = JSON.parse(fs.readFileSync(`${DIR}/datos/empresas.json`));
async function tomas(
  company,
  who,
  lista,
  { scale = 2, viewport = { width: 1500, height: 900 } } = {},
) {
  const solo = (process.argv[2] ?? '').split(',');
  const browser = await chromium.launch();
  const s = await openAs(browser, emp[company][who], {
    password: who === 'owner' ? 'QaVerificador!2026' : 'QaMiembro!2026',
    deviceScaleFactor: scale,
    viewport,
  });
  s.page.setDefaultTimeout(12000);
  const out = `${DIR}/shots`;
  fs.mkdirSync(out, { recursive: true });
  const foto = async (name, opts = {}) => {
    await s.page.waitForTimeout(250);
    await s.page.screenshot({ path: `${out}/${name}.png`, ...opts });
    await M.clear(s.page);
    console.log('foto', name);
  };
  for (const [name, fn] of Object.entries(lista)) {
    if (!solo.some((parte) => name.includes(parte))) continue;
    try {
      await fn(s, foto);
    } catch (e) {
      console.log(
        'FALLA',
        name,
        String(e.message).split('\n')[0].slice(0, 220),
      );
      await s.page
        .screenshot({ path: `${DIR}/explorar/fallo-${name}.png` })
        .catch(() => {});
      await M.clear(s.page).catch(() => {});
    }
  }
  await s.save();
  await browser.close();
}
const fila = (page, texto) =>
  page
    .locator('tr, [role="row"]')
    .filter({ hasText: texto })
    .filter({ visible: true });
const texto = (page, t) => page.getByText(t).filter({ visible: true });
module.exports = {
  DIR,
  tomas,
  fila,
  texto,
  emp,
  datos: (n) => JSON.parse(fs.readFileSync(`${DIR}/datos/${n}.json`)),
  ...M,
};
