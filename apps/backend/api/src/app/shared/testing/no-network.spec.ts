import axios from 'axios';

/** The test runner refuses the network beyond this machine (audit 2026-12-13, A-08). */
describe('tests have no network', () => {
  it('refuses a request to a public host at once, naming it', async () => {
    const started = Date.now();
    await expect(axios.get('https://statusecf.dgii.gov.do/api/estatusservicios/verificarestado', { timeout: 10_000, proxy: false }))
      .rejects.toThrow(/Network access is disabled in tests/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
