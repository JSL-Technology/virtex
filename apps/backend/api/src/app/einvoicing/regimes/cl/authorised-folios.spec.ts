import * as crypto from 'node:crypto';
import { assertAuthorises, readAuthorisedFolios } from './authorised-folios';
import { authorisationFile } from './authorised-folios.testing';

/**
 * The SII's authorisation of folios, read whole and checked (F-47). It was read with three lazy
 * regular expressions, and nothing checked that the file was the company's, for the range it was
 * registered as, or that its key was the one its `DA` names.
 */
describe('the SII authorisation of folios', () => {
  const RUT = '76123456-7';

  it('reads a file as the SII delivers it, and keeps its CAF without the key that seals it', () => {
    const file = authorisationFile({
      rut: RUT,
      documentType: '33',
      from: 101,
      to: 200,
      authorisedOn: '2026-03-02',
      name: 'COMPAÑÍA DEL SUR SPA',
    });

    const folios = readAuthorisedFolios(file.xml);

    expect(folios).toMatchObject({
      issuerRut: RUT,
      documentType: '33',
      from: 101,
      to: 200,
      authorisedOn: '2026-03-02',
    });
    expect(folios.privateKeyPem).toContain('BEGIN RSA PRIVATE KEY');
    // The CAF the timbre carries: the DA and the SII's seal, nothing else — never the private key.
    expect(
      folios.caf.startsWith(
        '<CAF version="1.0"><DA><RE>76123456-7</RE><RS>COMPAÑÍA DEL SUR SPA</RS>',
      ),
    ).toBe(true);
    expect(folios.caf.endsWith('</FRMA></CAF>')).toBe(true);
    expect(folios.caf).not.toContain('RSASK');
    expect(folios.caf).not.toContain('PRIVATE KEY');
    // Only the whitespace between tags goes; the modulus keeps the line breaks it was printed with.
    expect(folios.caf).not.toMatch(/>\s+</);
    expect(folios.caf).toMatch(/<M>[A-Za-z0-9+/=]+\n[A-Za-z0-9+/=]/);
  });

  it('refuses a file whose private key is not the pair of the public key its DA names', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 1024,
    });
    const file = authorisationFile({ rut: RUT, privateKeyOf: privateKey });

    expect(() => readAuthorisedFolios(file.xml)).toThrow(
      expect.objectContaining({
        messageKey: 'einvoicing.cl.caf_keys_do_not_match',
      }),
    );
  });

  it.each([
    [
      'a document type',
      (xml: string) =>
        xml.replace(
          '<AUTORIZACION>',
          '<!DOCTYPE x [<!ENTITY e "e">]><AUTORIZACION>',
        ),
      'einvoicing.cl.caf_malformed',
    ],
    [
      'a tag left open',
      (xml: string) => xml.replace('</FA>', ''),
      'einvoicing.cl.caf_malformed',
    ],
    [
      'a character read with the wrong encoding',
      (xml: string) => xml.replace('EMPRESA', 'EMPRES\uFFFD'),
      'einvoicing.cl.caf_misread_encoding',
    ],
    [
      'another root',
      (xml: string) => xml.replace(/AUTORIZACION>/g, 'AUTH>'),
      'einvoicing.cl.caf_not_an_authorisation',
    ],
    [
      'no private key',
      (xml: string) => xml.replace(/<RSASK>[^]*<\/RSASK>/, ''),
      'einvoicing.cl.caf_part_missing',
    ],
    [
      'no seal of the SII',
      (xml: string) => xml.replace(/<FRMA[^]*<\/FRMA>/, ''),
      'einvoicing.cl.caf_part_missing',
    ],
    [
      'a seal by another algorithm',
      (xml: string) => xml.replace('SHA1withRSA', 'SHA256withRSA'),
      'einvoicing.cl.caf_part_missing',
    ],
    [
      'a range that ends before it starts',
      (xml: string) => xml.replace('<D>1</D>', '<D>500</D>'),
      'einvoicing.cl.caf_part_missing',
    ],
    [
      'a date that is not one',
      (xml: string) =>
        xml.replace('<FA>2026-01-15</FA>', '<FA>15/01/2026</FA>'),
      'einvoicing.cl.caf_part_missing',
    ],
  ])('refuses a file with %s', (_case, change, messageKey) => {
    const file = authorisationFile({ rut: RUT });

    expect(() => readAuthorisedFolios(change(file.xml))).toThrow(
      expect.objectContaining({ messageKey }),
    );
  });

  it('refuses the shape the fixtures had, with the private key inside the CAF', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 1024,
    });
    const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    const xml = `<AUTORIZACION><CAF version="1.0"><DA><RE>${RUT}</RE><TD>33</TD><RNG><D>1</D><H>100</H></RNG><FA>2026-01-15</FA></DA><RSASK>${pem}</RSASK></CAF></AUTORIZACION>`;

    expect(() => readAuthorisedFolios(xml)).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.cl.caf_part_missing' }),
    );
  });

  describe('is the authorisation of the range it is registered as', () => {
    const folios = readAuthorisedFolios(
      authorisationFile({ rut: RUT, documentType: '33', from: 1, to: 100 }).xml,
    );

    it('when the RUT, the type and the folios are the range’s', () => {
      expect(() =>
        assertAuthorises(folios, {
          issuerRut: RUT,
          documentType: '33',
          from: 1,
          to: 100,
        }),
      ).not.toThrow();
    });

    it.each([
      [
        'another company',
        { issuerRut: '77987654-3', documentType: '33', from: 1, to: 100 },
        'einvoicing.cl.caf_not_for_company',
      ],
      [
        'another type',
        { issuerRut: RUT, documentType: '34', from: 1, to: 100 },
        'einvoicing.cl.caf_not_for_type',
      ],
      [
        'other folios',
        { issuerRut: RUT, documentType: '33', from: 1, to: 50 },
        'einvoicing.cl.caf_range_differs',
      ],
    ])('and refuses a range of %s', (_case, range, messageKey) => {
      expect(() => assertAuthorises(folios, range)).toThrow(
        expect.objectContaining({ messageKey }),
      );
    });
  });
});
