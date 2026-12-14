import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { EcfSignerService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
const S = process.argv[2];
const signer = new EcfSignerService();
const cert = { privateKeyPem: readFileSync(`${S}/key.pem`, 'utf8'), certificatePem: readFileSync(`${S}/cert.pem`, 'utf8') } as any;
for (const f of readdirSync(`${S}/xml`)) {
  const xml = readFileSync(`${S}/xml/${f}`, 'utf8');
  const root = f.startsWith('rfce') ? 'RFCE' : 'ECF';
  const signed = signer.sign(xml, cert, root);
  writeFileSync(`${S}/signed/${f}`, signed);
  console.log(f, 'code=', signer.securityCode(signed), 'selfverify=', signer.verify(signed));
}
