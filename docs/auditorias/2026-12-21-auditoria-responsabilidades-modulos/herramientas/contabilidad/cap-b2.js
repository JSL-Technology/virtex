const {
  tomas,
  fila,
  texto,
  mark,
  nota,
  go,
  action,
  button,
  RED,
  AMBER,
  GREEN,
  toast,
  datos,
  menuItem,
  rail,
} = require('./captura');
tomas('Conta33', 'accountant', {
  async menu(s, foto) {
    const p = s.page;
    await go(s, '/accounting/journal-entries');
    await p.waitForTimeout(900);
    const items = await p
      .locator('nav.sidebar a.menu-item .label, .sidebar a .label')
      .allInnerTexts();
    console.log('menú del contador', items.length, items.join(' | '));
    await foto('c09a-menu-del-contador');
  },
  async activos(s, foto) {
    const p = s.page;
    await go(s, '/accounting/fixed-assets');
    await p.waitForTimeout(900);
    await foto('c09b-contador-sin-activos-fijos');
  },
  async cierre(s, foto) {
    const p = s.page;
    await go(s, '/accounting/closing/annual');
    await p.waitForTimeout(900);
    console.log(p.url().replace(/.*\/e\/[^/]+/, ''));
    await foto('c09c-contador-sin-cierre-anual');
  },
});
