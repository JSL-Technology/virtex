/** Conta33 (Contador de fábrica): pantallas de contabilidad que se le niegan. */
const { tomas, go } = require('./captura');
tomas('Conta33', 'accountant', {
  async cierre(s, foto) {
    await go(s, '/accounting/closing/annual-close');
    await s.page.waitForTimeout(900);
    console.log(s.page.url().replace(/^.*?\/\/[^/]+/, ''));
    await foto('c09c-contador-sin-cierre-anual');
  },
});
