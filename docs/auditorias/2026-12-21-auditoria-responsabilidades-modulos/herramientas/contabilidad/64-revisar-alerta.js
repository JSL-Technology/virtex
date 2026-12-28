/** ¿Qué hace «Revisar» en cada alerta del tablero? Conta33P, propietaria. */
const { tomas, go } = require('./captura');
tomas('Conta33P', 'owner', {
  async leer(s) {
    const p = s.page;
    const errores = [];
    p.on('console', (m) => {
      if (/error|warn/i.test(m.type())) errores.push(m.text().slice(0, 160));
    });
    p.on('pageerror', (e) =>
      errores.push('pageerror ' + e.message.slice(0, 160)),
    );
    for (const [nombre, re] of [
      ['agotados', /agotados/],
      ['período', /período/],
    ]) {
      await go(s, '/overview');
      await p.waitForTimeout(1800);
      const nav = [];
      const oye = (f) => {
        if (f === p.mainFrame()) nav.push(f.url().replace(/^.*?:4200/, ''));
      };
      p.on('framenavigated', oye);
      const a = p
        .locator('app-alerts-panel li.alert-item')
        .filter({ hasText: re })
        .first()
        .locator('a.alert-action');
      console.log(nombre, 'href =', await a.getAttribute('href'));
      await a.scrollIntoViewIfNeeded();
      await a.click();
      for (const ms of [1000, 2500, 3500]) {
        await p.waitForTimeout(ms);
        console.log(
          '  ',
          p.url().replace(/^.*\/e\/[^/]+/, ''),
          '| pestaña activa:',
          (
            await p
              .locator('.dv-active-tab')
              .first()
              .innerText()
              .catch(() => '?')
          ).replace(/\s+/g, ' '),
        );
      }
      console.log(
        '   navegaciones:',
        nav.map((u) => u.replace(/\/e\/[^/]+/, '')).join(' → ') || 'ninguna',
      );
      p.off('framenavigated', oye);
    }
    console.log(
      'consola:',
      [...new Set(errores)]
        .filter((e) => !/recaptcha|google/i.test(e))
        .slice(0, 6),
    );
  },
});
