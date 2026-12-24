import 'reflect-metadata';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EcfXmlBuilderService, EcfBuildContext } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfSignerService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';

const OUT = process.argv[2];
const Q = '/tmp/claude-0/s/257092491820/scratchpad/qa/cert/';
const cert = { privateKeyPem: readFileSync(Q + 'otro-key.pem', 'utf8'), certificatePem: readFileSync(Q + 'otro-cert.pem', 'utf8') };
const builder = new EcfXmlBuilderService();
const signer = new EcfSignerService();
const now = new Date(Date.now() - 4 * 3600 * 1000); // hora de RD
const dd = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
const hh = (d: Date) => `${dd(d)} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
const emisor = { rnc: '101010632', razonSocial: 'Otra Empresa SRL', direccion: 'Av. Abraham Lincoln 500', municipio: '010101', provincia: '010000', correo: 'fe@otra.do', numeroFacturaInterna: 'OE-0101' };
const ctx: EcfBuildContext = { tipoECF: '31', eNCF: process.argv[3] || 'E310000000101', fechaVencimientoSecuencia: '31-12-2027', tipoIngresos: '01', tipoPago: '2', fechaLimitePago: '18-01-2027', fechaEmision: dd(now), fechaHoraFirma: hh(now), emisor,
  comprador: { rnc: '130456781', razonSocial: 'Virtex Dev' },
  items: [{ nombre: 'Mantenimiento de servidores (diciembre)', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 15000, itbisTasa: 0.18 }] } as EcfBuildContext;
const xml = builder.build(ctx);
const signed = signer.sign(xml, cert, 'ECF');
const name = `101010632${ctx.eNCF}.xml`;
writeFileSync(join(OUT, name), signed);
console.log(JSON.stringify({ file: join(OUT, name), code: signer.securityCode(signed), selfVerify: signer.verify(signed) }));
