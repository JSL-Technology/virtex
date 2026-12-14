import { readFileSync, writeFileSync } from 'node:fs';
import { EcfSignerService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
const S = process.argv[2]; const s = new EcfSignerService();
const out = s.sign(readFileSync(`${S}/semilla.xml`,'utf8'), { privateKeyPem: readFileSync(`${S}/key.pem`,'utf8'), certificatePem: readFileSync(`${S}/cert.pem`,'utf8') } as any, 'SemillaModel');
writeFileSync(`${S}/semilla-firmada.xml`, out); console.log('verify', s.verify(out));
