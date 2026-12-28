import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as xmlbuilder from 'xmlbuilder';
import { EcfSigningKey, ecfStampUrl, securityCodeOf, serializeXml, signEcfXml } from '@virtex/shared/ecf';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { EcfSignerService } from './ecf-signer.service';
import { EcfBuildContext, EcfBuildError, EcfXmlBuilderService } from './ecf-xml-builder.service';
import { environmentWith } from '../../../config/testing/environment';

/**
 * A till without a connection writes and signs the e-CF with `@virtex/shared/ecf` (R-05). What it
 * hands the customer must be what the server would have written and signed: these tests hold the
 * shared code to the server's own serializer and signer, byte for byte.
 */
describe('the e-CF a till writes and signs is the server’s', () => {
  const FIXTURES = join(__dirname, '../../../../../../../../tools/fixtures/signing-certificates');
  const vault = new CertificateVaultService(environmentWith());
  const certificate = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-131190316.p12')), 'virtex-pruebas');
  const server = new EcfSignerService();
  const builder = new EcfXmlBuilderService();
  const der = certificate.certificatePem.replace(/-----[^-]+-----|\s/g, '');

  /** A key as a till holds it: WebCrypto, not extractable. */
  let key: EcfSigningKey;
  beforeAll(async () => {
    const pkcs8 = Buffer.from(
      (await import('node:crypto')).createPrivateKey(certificate.privateKeyPem).export({ type: 'pkcs8', format: 'der' }),
    );
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const held = await webcrypto.subtle.importKey('pkcs8', pkcs8, algorithm, false, ['sign']);
    key = {
      certificate: der,
      sign: async (data) => new Uint8Array(await webcrypto.subtle.sign(algorithm, held, data)),
      digest: async (data) => new Uint8Array(await webcrypto.subtle.digest('SHA-256', data)),
    };
  });

  /** A repeatable sequence, so a failure can be run again. */
  const sequence = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const PIECES = ['Café', ' ', '  ', '&', '<b>', '"', "'", '©', '€', '®', '—', 'ñ', '\n', '\t', '😀', '>', ']]>', '&amp;', '0', '%', 'x'];
  const words = (next: () => number) =>
    Array.from({ length: 1 + Math.floor(next() * 8) }, () => PIECES[Math.floor(next() * PIECES.length)]).join('');

  it('serializes any tree the way xmlbuilder did', () => {
    const next = sequence(7);
    const tree = (depth: number): Record<string, unknown> =>
      Object.fromEntries(
        Array.from({ length: Math.floor(next() * 5) }, (_, index) => {
          const kind = next();
          const leaf = () => (next() < 0.2 ? '' : next() < 0.3 ? Math.floor(next() * 100) : words(next));
          const value =
            depth > 0 && kind < 0.4 ? tree(depth - 1) : kind < 0.6 ? [leaf(), leaf()] : kind < 0.7 && depth > 0 ? [tree(depth - 1), tree(0)] : leaf();
          return [`E${index}`, value];
        }),
      );
    for (let i = 0; i < 400; i++) {
      const sample = tree(3);
      expect(serializeXml('ECF', sample)).toBe(xmlbuilder.create({ ECF: sample }, { encoding: 'UTF-8' }).end({ pretty: false }));
    }
  });

  const context = (nombre: string, overrides: Partial<EcfBuildContext> = {}): EcfBuildContext => ({
    tipoECF: '32',
    eNCF: 'E320000000007',
    tipoIngresos: '01',
    tipoPago: '1',
    formasPago: [{ forma: '1', monto: 15.64 }],
    fechaEmision: '22-12-2026',
    fechaHoraFirma: '22-12-2026 13:05:09',
    emisor: { rnc: '131190316', razonSocial: 'Empresa de pruebas & Cía', direccion: 'Av. 27 de Febrero 100' },
    items: [{ nombre, indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 13.25, itbisTasa: 0.18 }],
    itbis: { general: 0.18, reduced: 0.16 },
    ...overrides,
  });

  it('signs with the server’s bytes, whatever the text of the sale', async () => {
    const next = sequence(11);
    for (let i = 0; i < 25; i++) {
      const xml = builder.build(context(`P${words(next)}`));
      const signed = await signEcfXml(xml, key);
      expect(signed).toBe(server.sign(xml, certificate, 'ECF'));
      expect(server.verify(signed)).toBe(true);
      expect(securityCodeOf(signed)).toBe(server.securityCode(signed));
    }
  });

  it('digests the document, not a copy of it: changing a figure breaks the signature', async () => {
    const signed = await signEcfXml(builder.build(context('Pan')), key);
    expect(server.verify(signed.replace('<MontoTotal>15.64<', '<MontoTotal>15.65<'))).toBe(false);
  });

  it('points the QR at the consumo host with four fields below the summary threshold, and with seven elsewhere', () => {
    const endpoints = { timbre: 'https://ecf.example/ConsultaTimbre', timbreConsumo: 'https://fc.example/ConsultaTimbreFC' };
    expect(ecfStampUrl(builder.build(context('Pan')), 'Ab+/1=', endpoints)).toBe(
      'https://fc.example/ConsultaTimbreFC?RncEmisor=131190316&ENCF=E320000000007&MontoTotal=15.64&CodigoSeguridad=Ab%2B%2F1%3D',
    );
    const invoice = builder.build(
      context('Pan', { tipoECF: '31', eNCF: 'E310000000001', fechaVencimientoSecuencia: '31-12-2027', comprador: { rnc: '101234563', razonSocial: 'Cliente' } }),
    );
    expect(ecfStampUrl(invoice, 'abcdef', endpoints)).toBe(
      'https://ecf.example/ConsultaTimbre?RncEmisor=131190316&RncComprador=101234563&ENCF=E310000000001&FechaEmision=22-12-2026' +
        '&MontoTotal=15.64&FechaFirma=22-12-2026%2013%3A05%3A09&CodigoSeguridad=abcdef',
    );
  });

  it('drops the invisible characters of a pasted description instead of failing the sale', () => {
    const xml = builder.build(context('Pan\u000B de\u0000 agua\r\nintegral\uD83D'));
    expect(xml).toContain('<NombreItem>Pan de agua\nintegral</NombreItem>');
  });

  it('refuses, by name, an identifier it would have to alter', () => {
    const foreign = context('Pan', { comprador: { identificadorExtranjero: 'P\u0001123', razonSocial: 'Turista' } });
    let refused: unknown;
    try {
      builder.build(foreign);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(EcfBuildError);
    expect(refused).toMatchObject({ field: 'IdentificadorExtranjero', messageKey: 'einvoicing.do.value_has_unwritable_character' });
  });

  it('hashes with the same function the server’s signature library does', async () => {
    const data = new TextEncoder().encode('e-CF');
    expect(Buffer.from(await key.digest(data)).toString('hex')).toBe(createHash('sha256').update('e-CF').digest('hex'));
  });
});
