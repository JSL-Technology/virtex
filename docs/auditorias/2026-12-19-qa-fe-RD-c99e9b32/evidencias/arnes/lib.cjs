// QA helper: one browser session per step, state persisted between steps.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const QA = '/tmp/claude-0/s/257092491820/scratchpad/qa';
const STATE = path.join(QA, 'state.json');
async function open(opts = {}) {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 900 },
    deviceScaleFactor: opts.dsf || 2,
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
    storageState: opts.fresh || !fs.existsSync(STATE) ? undefined : STATE,
    ...(opts.device || {}),
  });
  const page = await context.newPage();
  const log = { console: [], pageerror: [], failed: [], http: [] };
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.console.push(`[${m.type()}] ${m.text().slice(0, 400)}`); });
  page.on('pageerror', (e) => log.pageerror.push(String(e.message).slice(0, 400)));
  page.on('requestfailed', (r) => log.failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', async (r) => {
    const u = r.url();
    if (u.includes(':3000/') && r.status() >= 400) {
      let body = ''; try { body = (await r.text()).slice(0, 300); } catch {}
      log.http.push(`${r.status()} ${r.request().method()} ${u.replace('http://localhost:3000', '')} ${body}`);
    }
  });
  const t0 = Date.now();
  return { browser, context, page, log, t0 };
}
async function shot(page, name, opts = {}) {
  const file = path.join(QA, 'shots', `${name}.png`);
  await page.screenshot({ path: file, fullPage: !!opts.full, ...(opts.clip ? { clip: opts.clip } : {}) });
  return file;
}
async function close(s, name) {
  await s.context.storageState({ path: STATE });
  fs.writeFileSync(path.join(QA, 'runs', `${name}.json`), JSON.stringify({ ms: Date.now() - s.t0, ...s.log }, null, 1));
  await s.browser.close();
  const l = s.log;
  console.log(`console=${l.console.length} pageerror=${l.pageerror.length} failed=${l.failed.length} http>=400=${l.http.length}`);
  [...l.pageerror, ...l.console.slice(0, 8), ...l.failed.slice(0, 5), ...l.http.slice(0, 10)].forEach((x) => console.log('  ', x));
}
module.exports = { open, shot, close, QA };
