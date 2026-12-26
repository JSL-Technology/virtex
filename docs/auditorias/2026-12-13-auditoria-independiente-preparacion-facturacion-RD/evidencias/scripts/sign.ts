import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EcfSignerService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
const [dir, out, key, cert] = process.argv.slice(2);
const s = new EcfSignerService();
const lc: any = { privateKeyPem: readFileSync(key, 'utf8'), certificatePem: readFileSync(cert, 'utf8') };
for (const f of readdirSync(dir).filter((x) => x.endsWith('.xml'))) {
  const raw = readFileSync(join(dir, f), 'utf8').replace(/<Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#"\/>/, '');
  const root = raw.includes('<RFCE') ? 'RFCE' : 'ECF';
  const signed = s.sign(raw, lc, root);
  writeFileSync(join(out, f), signed);
  console.log(f, 'self-verify', s.verify(signed), 'code', s.securityCode(signed));
}
