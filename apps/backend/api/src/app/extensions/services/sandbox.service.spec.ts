import { SandboxService } from './sandbox.service';
import { PluginAdmissionService } from './plugin-admission.service';
import { SigningKeyProvider } from './signing-key.provider';
import { environmentWith } from '../../config/testing/environment';
import { PLUGIN_POLICY } from '../config/plugin-policy.config';

/**
 * These prove the security envelope, not just that code runs: a bad signature is refused, an
 * infinite loop is stopped, a throw is contained with forensics, and egress without the granted
 * capability is denied. Admission and the sandbox share one key provider so a real signature made
 * by the pipeline is what the isolate verifies.
 */
describe('SandboxService', () => {
  let keys: SigningKeyProvider;
  let admission: PluginAdmissionService;
  let sandbox: SandboxService;

  const validSbom = { bomFormat: 'CycloneDX', specVersion: '1.4', components: [] };

  beforeAll(() => {
    const config = environmentWith({ ALLOW_EPHEMERAL_PLUGIN_KEYS: 'true', PLUGIN_DAST_MODE: 'best-effort' });
    keys = new SigningKeyProvider(config);
    admission = new PluginAdmissionService(keys, config);
    sandbox = new SandboxService(keys);
  });

  it('executes valid code with a valid signature', async () => {
    const code = 'const a = 1; const b = 2; log(a + b);';
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    expect(validation.status).toBe('approved');
    const result = await sandbox.run(code, validation.signature);
    expect(result.success).toBe(true);
  });

  it('refuses code without a valid signature', async () => {
    const result = await sandbox.run('log("hi");', 'not-a-real-signature');
    expect(result.success).toBe(false);
    expect(result.error).toContain('signature');
  });

  it('contains a throw and returns forensics', async () => {
    const code = 'throw new Error("Boom");';
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature);
    expect(result.success).toBe(false);
    expect(result.error).toContain('Boom');
    expect(result.forensicData).toBeDefined();
  });

  it('stops an infinite loop at the timeout', async () => {
    const code = 'while (true) {}';
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature, 50);
    expect(result.success).toBe(false);
    expect(result.error).toContain('timed out');
    expect(result.forensicData).toBeDefined();
  });

  it('denies egress without the granted capability', async () => {
    const code = 'await fetch("https://api.taxjar.com/");';
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature, 1000, []);
    expect(result.success).toBe(false);
    expect(result.logs.join(' ') + (result.error ?? '')).toContain('egress:http');
  });

  /**
   * The syscall boundary does not trust the payload's shape.
   *
   * `fetch` inside the isolate is a shim that sends `{ url }`, but the shim is not the boundary:
   * `__syscall` itself is on the isolate's global object, so an extension can call it with any
   * payload it likes. It was typed `any` on the host side and `payload.url` went to the network
   * layer unchecked — an object, a number, a missing field. It is refused before anything is
   * fetched, even with the egress capability granted.
   */
  it.each([
    ['a number', '{ url: 42 }'],
    ['an object', '{ url: { href: "https://api.taxjar.com/" } }'],
    ['no url at all', '{ href: "https://api.taxjar.com/" }'],
    ['not an object', '"https://api.taxjar.com/"'],
  ])('refuses a fetch syscall whose payload is %s, before fetching anything', async (_label, payload) => {
    const code = `const answer = JSON.parse(await __syscall('fetch', ${payload})); log(answer.ok + ' ' + answer.error);`;
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature, 1000, ['egress:http']);
    expect(result.logs.join(' ')).toContain('false Invalid http.fetch payload');
  });

  /**
   * A plugin's log is complete and in order.
   *
   * `log` was an asynchronous syscall nobody awaited, so the lines a plugin wrote just before it
   * returned were still in flight when `run` handed back the log and disposed of the isolate: the
   * end of the log — usually what the plugin did — was kept or lost depending on load.
   */
  it('keeps every line a plugin logs right before it returns, in order', async () => {
    const code = `for (let i = 0; i < 50; i++) log('line ' + i);`;
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature, 1000, []);
    expect(result.success).toBe(true);
    expect(result.logs).toEqual(Array.from({ length: 50 }, (_, i) => `line ${i}`));
  });

  it('bounds the log: a hundred lines, each of at most two thousand characters', async () => {
    const code = `log('x'.repeat(5000)); for (let i = 0; i < 200; i++) log('line ' + i);`;
    const validation = await admission.validatePlugin({ name: 'test', code, sbom: validSbom });
    const result = await sandbox.run(code, validation.signature, 1000, []);
    expect(result.logs).toHaveLength(100);
    expect(result.logs[0]).toHaveLength(2_001);
    expect(result.logs[0].endsWith('…')).toBe(true);
    expect(result.logs[99]).toBe('line 98');
  });

  it('runs a valid WebAssembly module', async () => {
    const wasmBuffer = Buffer.from([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
      0x03, 0x02, 0x01, 0x00,
      0x07, 0x08, 0x01, 0x04, 0x6d, 0x61, 0x69, 0x6e, 0x00, 0x00,
      0x0a, 0x06, 0x01, 0x04, 0x00, 0x41, 0x2a, 0x0b,
    ]);
    const result = await sandbox.runWasm(wasmBuffer, 5000);
    expect(result.success).toBe(true);
    expect(result.logs.some((l) => l.includes('42'))).toBe(true);
  }, 10000);

  describe('política de egreso', () => {
    const fetchThrough = (url: string) =>
      (sandbox as unknown as { doSecureFetch: (u: string) => Promise<string> })
        .doSecureFetch(url);

    it('rechaza un host que la política no permite', async () => {
      await expect(fetchThrough('https://evil.example.com/')).rejects.toThrow(/not allowed/);
    });

    it('exige que el host coincida EXACTAMENTE con la lista', async () => {
      // `endsWith('.' + allowed)` admitía todo subdominio de un host permitido, incluido uno cuyo
      // DNS controla otra persona. Con la re-resolución que había debajo, ese era el camino SSRF
      // completo. Un comodín sigue siendo expresable, pero hay que escribirlo: `*.example.com`.
      await expect(fetchThrough('https://atacante.api.taxjar.com/')).rejects.toThrow(/not allowed/);
    });

    it('rechaza cualquier esquema que no sea https', async () => {
      // Sin esto, `file:` y `http:` llegaban al parser de URL y pasaban la comprobación de host.
      await expect(fetchThrough('http://api.taxjar.com/')).rejects.toThrow(/only https/);
      await expect(fetchThrough('file:///etc/passwd')).rejects.toThrow(/only https/);
    });

    // Qué direcciones llevan adentro lo prueba quien lo decide (`common/net`). Aquí, que un nombre
    // permitido que lleva adentro no se alcanza: la lista la escribe una persona, el DNS lo cambia otra.
    it('no alcanza una dirección de dentro aunque la política permita su nombre', async () => {
      const allowed = PLUGIN_POLICY.egress.allowlist as string[];
      allowed.push('localhost', '169.254.169.254', '168.63.129.16');
      try {
        for (const inside of ['https://localhost/', 'https://169.254.169.254/latest/meta-data/', 'https://168.63.129.16/']) {
          await expect(fetchThrough(inside)).rejects.toThrow(/private_address/);
        }
      } finally {
        allowed.splice(-3);
      }
    });
  });
});
