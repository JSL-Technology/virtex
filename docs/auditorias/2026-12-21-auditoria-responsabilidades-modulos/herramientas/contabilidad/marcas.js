/**
 * Lo que comparten las tandas de capturas: contorno y etiqueta sobre lo que se señala, ir a una pantalla y leer
 * el aviso que responde. Las marcas se dibujan encima de la página real, que no se altera, y se retiran tras la foto.
 */
const RED = '#d92d20';
const GREEN = '#067647';
const AMBER = '#b54708';

/** Contorno y etiqueta. `side`: arriba (por defecto), abajo o derecha. */
async function mark(target, label, color = RED, side = 'arriba') {
  const loc = target.first();
  await loc.waitFor({ state: 'visible', timeout: 12000 });
  await loc.evaluate(
    (el, [text, c, where]) => {
      el.style.outline = `3px solid ${c}`;
      el.style.outlineOffset = '2px';
      if (!text) return;
      const tag = document.createElement('span');
      tag.textContent = text;
      tag.setAttribute('data-qa33-tag', '');
      Object.assign(tag.style, {
        position: 'fixed',
        zIndex: 2147483000,
        background: c,
        color: '#fff',
        font: '600 11.5px/1.35 system-ui, sans-serif',
        padding: '3px 7px',
        borderRadius: '4px',
        pointerEvents: 'none',
        maxWidth: '460px',
      });
      document.body.appendChild(tag);
      const b = el.getBoundingClientRect();
      const t = tag.getBoundingClientRect();
      const W = document.documentElement.clientWidth;
      let left = where === 'derecha' ? b.right + 10 : b.left;
      let top =
        where === 'abajo'
          ? b.bottom + 7
          : where === 'derecha'
            ? b.top + (b.height - t.height) / 2
            : b.top - t.height - 6;
      if (left + t.width > W - 6) left = W - t.width - 6;
      tag.style.left = `${Math.max(4, left)}px`;
      tag.style.top = `${Math.max(4, top)}px`;
    },
    [label, color, side],
  );
}
/** Solo la etiqueta, sin contorno, junto a otro elemento: para no tapar la fila que se señala. */
async function nota(target, label, color = RED, side = 'abajo') {
  const loc = target.first();
  await loc.waitFor({ state: 'visible', timeout: 12000 });
  await loc.evaluate(
    (el, [text, c, where]) => {
      const tag = document.createElement('span');
      tag.textContent = text;
      tag.setAttribute('data-qa33-tag', '');
      Object.assign(tag.style, {
        position: 'fixed',
        zIndex: 2147483000,
        background: c,
        color: '#fff',
        font: '600 12px/1.4 system-ui, sans-serif',
        padding: '4px 8px',
        borderRadius: '4px',
        pointerEvents: 'none',
        maxWidth: '620px',
      });
      document.body.appendChild(tag);
      const b = el.getBoundingClientRect();
      const t = tag.getBoundingClientRect();
      const W = document.documentElement.clientWidth;
      const H = document.documentElement.clientHeight;
      let left =
        where === 'derecha'
          ? b.right + 10
          : where === 'fin'
            ? b.right - t.width
            : b.left;
      let top =
        where === 'arriba'
          ? b.top - t.height - 6
          : where === 'derecha'
            ? b.top + (b.height - t.height) / 2
            : b.bottom + 7;
      if (left + t.width > W - 6) left = W - t.width - 6;
      if (top + t.height > H - 26) top = H - t.height - 26;
      tag.style.left = `${Math.max(4, left)}px`;
      tag.style.top = `${Math.max(4, top)}px`;
    },
    [label, color, side],
  );
}
const clear = (page) =>
  page.evaluate(() => {
    document.querySelectorAll('[data-qa33-tag]').forEach((t) => t.remove());
    document.querySelectorAll('*').forEach((el) => {
      if (el.style?.outline) el.style.outline = '';
    });
  });
async function go(s, route) {
  await s.page.goto(
    route.startsWith('#') ? `${s.base}/overview${route}` : s.base + route,
  );
  await s.page
    .waitForLoadState('networkidle', { timeout: 9000 })
    .catch(() => {});
  await s.page.waitForTimeout(900);
}
const panel = (page) =>
  page.locator('.dv-groupview, .dv-content-container, main').last();
const action = (page, name) =>
  page
    .locator('button, a')
    .filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) })
    .filter({ visible: true });
const button = (page, name) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });
async function toast(page) {
  const t = page.locator('app-toast').last();
  await t.waitFor({ timeout: 12000 });
  await page.waitForTimeout(350);
  return { loc: t, text: (await t.innerText()).replace(/\s+/g, ' ').trim() };
}

module.exports = {
  RED,
  GREEN,
  AMBER,
  mark,
  nota,
  clear,
  go,
  panel,
  action,
  button,
  toast,
};
