/** ¿Llevan a alguna parte las direcciones de pantalla que envía el servidor? Conta33, propietaria. */
const { tomas, mark, nota, go, RED } = require('./captura');
const direcciones = [
  '/inventory',
  '/journal-entries/00000000-0000-4000-8000-000000000001/edit',
  '/accounting/journal-entries/00000000-0000-4000-8000-000000000001',
  '/settings/security',
  '/settings/ai',
  '/accounting/periods',
];
tomas('Conta33', 'owner', {
  async leer(s) {
    for (const d of direcciones) {
      await go(s, d);
      await s.page.waitForTimeout(900);
      const t = (await s.page.locator('body').innerText()).replace(/\s+/g, ' ');
      const m = /P[áa]gina no encontrada[^.]*\.?[^.]*\./i.exec(t);
      console.log(
        d,
        '→',
        s.page.url().replace(/^.*\/e\/[^/]+/, ''),
        m ? `ROTA: ${m[0].slice(0, 160)}` : 'llega',
      );
    }
  },
  async tablero(s) {
    const r = await s.page.evaluate(async () => {
      const x = await fetch('http://localhost:3000/api/v1/dashboard/alerts', {
        credentials: 'include',
      });
      return { st: x.status, cuerpo: await x.json().catch(() => null) };
    });
    console.log('alertas', JSON.stringify(r).slice(0, 700));
  },
});
