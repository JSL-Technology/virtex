/** Conta33P (propietario): baja que la pantalla no deja registrar, avisos de la consolidación y evidencia que no se puede abrir. */
const {
  tomas,
  fila,
  texto,
  mark,
  nota,
  go,
  button,
  RED,
  AMBER,
  GREEN,
  toast,
  datos,
} = require('./captura');
const elegir = async (p, inputId, busca) => {
  const c = p.locator(`#${inputId}`).filter({ visible: true }).last();
  await c.click();
  await p.keyboard.type(busca, { delay: 40 });
  await p.waitForTimeout(900);
  await p.locator('[role="option"]').filter({ visible: true }).first().click();
  await p.waitForTimeout(300);
};
tomas('Conta33P', 'owner', {
  async baja(s, foto) {
    const p = s.page;
    const d = datos('baja-diaria');
    await go(s, `/accounting/fixed-assets/${d.asset}/dispose`);
    await p.waitForTimeout(900);
    const f = p.locator('#fd-date').filter({ visible: true }).last();
    await f.fill('2026-12-20');
    await f.press('Tab');
    await p.locator('#fd-price').last().fill('118000');
    await p.locator('#fd-reason').last().fill('QA- Venta del equipo');
    await p.waitForTimeout(500);
    console.log('fecha', await f.inputValue());
    await elegir(p, 'fd-cash', '1120');
    await elegir(p, 'fd-loss', '5600').catch(async (e) => {
      console.log('pérdida: sin 5600', e.message.split('\n')[0]);
    });
    console.log(
      (
        await p
          .locator('dl.doc-facts')
          .filter({ visible: true })
          .last()
          .innerText()
      ).replace(/\s+/g, ' '),
    );
    const res = p.locator('dl.doc-facts').filter({ visible: true }).last();
    await button(p, 'Registrar baja').last().click();
    const t = await toast(p).catch(() => ({ text: '(sin aviso)' }));
    console.log('respuesta:', t.text);
    await mark(
      res.locator('div').last(),
      'La pantalla anuncia una pérdida y solo pide la cuenta de pérdida; el servidor responde que hay ganancia',
      RED,
      'derecha',
    );
    await foto(
      'c23a-baja-anuncia-perdida-y-el-servidor-pide-la-cuenta-de-ganancia',
    );
  },
  async trasBaja(s, foto) {
    const p = s.page;
    const d = datos('baja-diaria');
    await go(s, `/accounting/fixed-assets/${d.asset}`);
    await p.waitForTimeout(1200);
    console.log(
      'botones:',
      (
        await p
          .locator('.dv-content-container button, .dv-content-container a')
          .filter({ visible: true })
          .allInnerTexts()
      )
        .map((t) => t.trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 600),
    );
    await foto('c23b-activo-dado-de-baja-sin-deshacer');
    await go(s, `/accounting/journal-entries/${d.entry}/edit`);
    await p.waitForTimeout(900);
    console.log(
      'asiento de la baja:',
      (
        await p
          .locator('.entry-locked')
          .filter({ visible: true })
          .last()
          .innerText()
      ).replace(/\s+/g, ' '),
    );
  },
  async grupo(s, foto) {
    const p = s.page;
    await go(s, '/accounting/consolidation');
    await p.waitForTimeout(600);
    await button(p, 'Consolidar').last().click();
    await p.waitForTimeout(2500);
    const w = p.locator('.cons-warnings li').filter({ visible: true }).first();
    await w.scrollIntoViewIfNeeded();
    await mark(
      w,
      'Avisa de que falta el mapeo de cuentas, pero ninguna pantalla permite hacerlo',
      RED,
      'abajo',
    );
    await foto('c21a-consolidacion-pide-un-mapeo-que-no-tiene-pantalla');
    const f = fila(p, '5990');
    console.log('cuenta propia de la filial en el grupo:', await f.count());
  },
  async evidencia(s, foto) {
    const p = s.page;
    const a = datos('ajuste-pendiente');
    await go(s, `/accounting/audit-adjustments/${a.id}`);
    await p.waitForTimeout(900);
    const e = texto(p, 'QA-carta-del-auditor.pdf').last();
    await e.scrollIntoViewIfNeeded();
    console.log(
      'enlaces a la evidencia:',
      await p.locator('a').filter({ hasText: 'QA-carta-del-auditor' }).count(),
    );
    await mark(
      e,
      'La evidencia adjunta es solo un nombre: no se puede abrir ni descargar',
      RED,
      'abajo',
    );
    await foto('c30b-evidencia-adjunta-que-no-se-puede-abrir');
  },
});
