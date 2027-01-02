import * as crypto from 'node:crypto';
import { FiscalRangeSecretKind } from '../entities/fiscal-document-range.entity';
import { authorisationFile } from '../regimes/cl/authorised-folios.testing';
import type { RangeSecretSubject } from '../regimes/range-secret';
import { checkedRangeSecret } from './range-secrets';

/**
 * What an authority issues with a range is checked before the range is kept (F-47): a range whose
 * secret is missing or another's draws numbers no document can be issued with.
 */
describe('checkedRangeSecret', () => {
  const subject: RangeSecretSubject = {
    companyTaxId: '761234567',
    documentType: '33',
    from: 1,
    to: 100,
  };

  describe('the SII’s authorisation of folios', () => {
    const file = (
      overrides: Partial<Parameters<typeof authorisationFile>[0]> = {},
    ) =>
      authorisationFile({
        rut: '76123456-7',
        documentType: '33',
        from: 1,
        to: 100,
        ...overrides,
      }).xml;

    it('keeps the company’s authorisation for the range exactly as it was delivered', () => {
      const xml = file();
      expect(
        checkedRangeSecret(
          FiscalRangeSecretKind.AUTHORISED_FOLIOS,
          xml,
          subject,
        ),
      ).toBe(xml);
      // The RUT as the company recorded it, with or without its punctuation.
      expect(
        checkedRangeSecret(FiscalRangeSecretKind.AUTHORISED_FOLIOS, xml, {
          ...subject,
          companyTaxId: '76.123.456-7',
        }),
      ).toBe(xml);
    });

    it.each<[string, string, Partial<RangeSecretSubject>, string]>([
      [
        'another company’s',
        file({ rut: '77987654-3' }),
        {},
        'einvoicing.cl.caf_not_for_company',
      ],
      [
        'another type’s',
        file({ documentType: '34' }),
        {},
        'einvoicing.cl.caf_not_for_type',
      ],
      [
        'another range’s',
        file({ from: 1, to: 50 }),
        {},
        'einvoicing.cl.caf_range_differs',
      ],
      [
        'a company without a RUT',
        file(),
        { companyTaxId: null },
        'einvoicing.cl.organization_has_no_rut_sii_does',
      ],
      [
        'a file that is not XML',
        'RSASK=clave',
        {},
        'einvoicing.cl.caf_malformed',
      ],
    ])('refuses %s', (_case, xml, change, messageKey) => {
      expect(() =>
        checkedRangeSecret(FiscalRangeSecretKind.AUTHORISED_FOLIOS, xml, {
          ...subject,
          ...change,
        }),
      ).toThrow(expect.objectContaining({ messageKey }));
    });

    it('refuses an authorisation whose key is not the pair of the one it authorised', () => {
      const xml = file({
        privateKeyOf: crypto.generateKeyPairSync('rsa', { modulusLength: 1024 })
          .privateKey,
      });
      expect(() =>
        checkedRangeSecret(
          FiscalRangeSecretKind.AUTHORISED_FOLIOS,
          xml,
          subject,
        ),
      ).toThrow(
        expect.objectContaining({
          messageKey: 'einvoicing.cl.caf_keys_do_not_match',
        }),
      );
    });
  });

  describe('the DIAN’s technical key', () => {
    it('keeps the key as one token, without the whitespace a paste leaves around it', () => {
      expect(
        checkedRangeSecret(
          FiscalRangeSecretKind.TECHNICAL_KEY,
          '  fc8eac422eba16e22ffd8c6f94b3f40a6e38162c\n',
          subject,
        ),
      ).toBe('fc8eac422eba16e22ffd8c6f94b3f40a6e38162c');
    });

    it.each([
      ['two keys', 'abc def'],
      ['a key over two lines', 'abc\ndef'],
      ['nothing', '   '],
    ])('refuses %s', (_case, key) => {
      expect(() =>
        checkedRangeSecret(FiscalRangeSecretKind.TECHNICAL_KEY, key, subject),
      ).toThrow(
        expect.objectContaining({
          messageKey: 'einvoicing.co.technical_key_malformed',
        }),
      );
    });
  });
});
