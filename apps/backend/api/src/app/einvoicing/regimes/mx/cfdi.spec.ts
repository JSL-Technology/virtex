import * as crypto from 'crypto';
import { CfdiBuilder, CfdiBuildInput } from './cfdi.builder';
import { XmlSignatureService } from '../xml-signature.service';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import type { DocumentBuyer } from '../document-buyer';

/**
 * CFDI 4.0 — the comprobante, and the seal the SAT verifies.
 *
 * These assert the two things that decide whether a document is accepted: that every attribute the
 * schema requires is present and carries the value the invoice actually holds, and that the seal
 * verifies against the cadena original recomputed **from the transmitted XML** — which is what the
 * PAC and the SAT do. A test that checked only for the presence of a `Sello` attribute would pass
 * on a document sealed over the wrong projection, which is the failure that produces a rejection
 * saying "sello inválido" while every figure in the document looks right.
 */
describe('CFDI 4.0', () => {
  const builder = new CfdiBuilder();
  const signatures = new XmlSignatureService();

  const organization = {
    id: 'org-1',
    country: 'MX',
    legalName: 'DEMOSTRACIONES DEL NORTE SA DE CV',
    taxId: 'AAA010101AAA',
    postalCode: '64000',
    fiscalProfile: { regimenFiscal: '601' },
  } as unknown as Organization;

  // The buyer as the invoice froze it (L-8b2): DomicilioFiscalReceptor is the postal code the
  // document recorded, not the customer record's on the day it is built again.
  const buyer: DocumentBuyer = {
    name: 'COMPRADORA DEL BAJIO SA DE CV',
    identity: { taxId: 'BBB020202BB1', document: { code: 'RFC', country: 'MX' } },
    kind: 'company',
    address: null,
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: null,
    stateOrProvince: null,
    postalCode: '37000',
    country: 'MX',
    // Its régimen fiscal and the use it asked for, as the customer answered its market (L-8b3f).
    fiscalProfile: { regimenFiscal: '601', usoCfdi: 'G01' },
  };

  const invoice = {
    id: 'inv-1',
    invoiceNumber: 'F-000123',
    customerId: 'cus-1',
    issueDate: '2026-06-10',
    currencyCode: 'MXN',
    exchangeRate: 1,
    subtotal: 1_000,
    discountTotal: 0,
    taxedTotal: 1_000,
    tax: 160,
    total: 1_160,
    type: InvoiceType.INVOICE,
    // What the market's numbering recorded at issuance (markets/<cc>/documents.ts).
    fiscalDocumentType: 'I',
    lineItems: [
      {
        description: 'Servicio de consultoría',
        quantity: 1,
        price: 1_000,
        lineSubtotal: 1_000,
        taxableBase: 1_000,
        taxRate: 0.16,
        taxAmount: 160,
        discountAmount: 0,
        fiscalCodes: { claveProdServ: '80101500', claveUnidad: 'E48' },
      },
    ],
  } as unknown as Invoice;

  /**
   * The CFDI a note relates to, as `modifiedDocumentOf` resolves it.
   *
   * No `fiscalNumber`: a CFDI has none. Its identity is the UUID the PAC wrote when it stamped the
   * document, which the submission recorded as the authority's handle.
   */
  const RELATED = {
    fiscalNumber: null,
    documentType: 'I',
    issueDate: '2026-06-01',
    documentKey: null,
    authorityHandle: '5FB2822E-396D-4725-8521-CDC4BDD20CCF',
    // A CFDI is counted by nobody: no series, no consecutive, only the UUID.
    sequence: null,
    series: null,
    reasonCode: '01',
    reasonText: 'Devolución parcial',
  };

  const input = (overrides: Partial<CfdiBuildInput> = {}): CfdiBuildInput => ({
    invoice,
    organization,
    buyer,
    issuerRegime: '601',
    issuingPostalCode: '64000',
    certificateNumber: '30001000000400002435',
    certificateBase64: 'TUlJRmFrZQ==',
    ...overrides,
  });

  describe('the comprobante', () => {
    it('carries the attributes the schema requires, with the invoice’s own figures', () => {
      const xml = builder.build(input());

      expect(xml).toContain('Version="4.0"');
      expect(xml).toContain('Folio="F-000123"');
      expect(xml).toContain('SubTotal="1000.00"');
      expect(xml).toContain('Total="1160.00"');
      expect(xml).toContain('Moneda="MXN"');
      expect(xml).toContain('TipoDeComprobante="I"');
      expect(xml).toContain('LugarExpedicion="64000"');
      expect(xml).toContain('NoCertificado="30001000000400002435"');
      // The SAT reads the date as the issuing place's local time, with no zone designator.
      expect(xml).toMatch(/Fecha="2026-06-10T\d{2}:\d{2}:\d{2}"/);
    });

    it('names both parties with their RFC, regime and postal code', () => {
      const xml = builder.build(input());

      expect(xml).toContain('Rfc="AAA010101AAA"');
      expect(xml).toContain('RegimenFiscal="601"');
      expect(xml).toContain('Rfc="BBB020202BB1"');
      expect(xml).toContain('DomicilioFiscalReceptor="37000"');
    });

    describe('the receiver’s regime and use (L-8b3f)', () => {
      const receptorOf = (xml: string) => xml.slice(xml.indexOf('<cfdi:Receptor'), xml.indexOf('/>', xml.indexOf('<cfdi:Receptor')));

      it('states the regime and the use the receiver declared, where `616` and `G03` went for every one', () => {
        const receptor = receptorOf(builder.build(input()));
        expect(receptor).toContain('RegimenFiscalReceptor="601"');
        expect(receptor).toContain('UsoCFDI="G01"');
      });

      it('states a natural person’s personal deduction, under a regime the catalogue admits it for', () => {
        const receptor = receptorOf(
          builder.build(
            input({
              buyer: {
                ...buyer,
                name: 'ANA PÉREZ LÓPEZ',
                identity: { taxId: 'PELA800101AB1', document: { code: 'RFC', country: 'MX' } },
                kind: 'individual',
                fiscalProfile: { regimenFiscal: '605', usoCfdi: 'D01' },
              },
            }),
          ),
        );
        expect(receptor).toContain('RegimenFiscalReceptor="605"');
        expect(receptor).toContain('UsoCFDI="D01"');
      });

      const person = { name: 'ANA PÉREZ LÓPEZ', identity: { taxId: 'PELA800101AB1', document: { code: 'RFC', country: 'MX' } }, kind: 'individual' as const };
      it.each([
        ['has not answered', {}, {}, 'invoices.buyer_fiscal_field_missing', 'Régimen fiscal'],
        ['states no use', {}, { regimenFiscal: '601' }, 'invoices.buyer_fiscal_field_missing', 'Uso del CFDI'],
        // CFDI40158: the regime of a natural person, stated by a company.
        ['states a regime of another kind of person', {}, { regimenFiscal: '605', usoCfdi: 'G03' }, 'invoices.buyer_fiscal_field_invalid', 'Régimen fiscal'],
        // CFDI40161: a personal deduction is a natural person's.
        ['states a use of another kind of person', {}, { regimenFiscal: '601', usoCfdi: 'D01' }, 'invoices.buyer_fiscal_field_invalid', 'Uso del CFDI'],
        // CFDI40161: the pair every receiver was given, which the catalogue refuses even to the
        // natural person without obligations it fits.
        ['states a use its regime does not admit', person, { regimenFiscal: '616', usoCfdi: 'G03' }, 'invoices.buyer_fiscal_field_invalid', 'Uso del CFDI'],
        // No longer in force since 1 January 2027.
        ['states a regime the catalogue ended', {}, { regimenFiscal: '623', usoCfdi: 'G03' }, 'invoices.buyer_fiscal_field_invalid', 'Régimen fiscal'],
      ])('refuses a receiver that %s, naming the field, and writes no default in its place', (_case, who, fiscalProfile, messageKey, field) => {
        expect(() => builder.build(input({ buyer: { ...buyer, ...who, fiscalProfile } }))).toThrow(expect.objectContaining({ messageKey, params: { field, authority: 'SAT' } }));
      });

      it('states the one use the catalogue admits of a natural person without obligations beside `S01`', () => {
        const receptor = receptorOf(builder.build(input({ buyer: { ...buyer, ...person, fiscalProfile: { regimenFiscal: '616', usoCfdi: 'G02' } } })));
        expect(receptor).toContain('RegimenFiscalReceptor="616"');
        expect(receptor).toContain('UsoCFDI="G02"');
      });
    });

    it('states the tax per concepto and again in the document summary', () => {
      const xml = builder.build(input());

      // `002` is IVA. `Tasa` with the rate to six decimals, and the base it was charged on.
      expect(xml).toContain('Impuesto="002"');
      expect(xml).toContain('TipoFactor="Tasa"');
      expect(xml).toContain('TasaOCuota="0.160000"');
      expect(xml).toContain('Base="1000.00"');
      expect(xml).toContain('TotalImpuestosTrasladados="160.00"');
      // Object of tax, because it bears some.
      expect(xml).toContain('ObjetoImp="02"');
    });

    it('issues a credit note as an egreso', () => {
      const xml = builder.build(
        input({
          invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: 'E' } as Invoice,
          modifies: RELATED,
        }),
      );

      expect(xml).toContain('TipoDeComprobante="E"');
    });

    it('carries the exchange rate only when the document is not in pesos', () => {
      expect(builder.build(input())).not.toContain('TipoCambio');

      const inDollars = builder.build(
        input({
          invoice: { ...invoice, currencyCode: 'USD', exchangeRate: 17.5 } as Invoice,
        }),
      );
      expect(inDollars).toContain('Moneda="USD"');
      expect(inDollars).toContain('TipoCambio="17.500000"');
    });

    it('refuses a line with no SAT catalogue codes rather than inventing them', () => {
      // `ClaveProdServ` is drawn from a catalogue of some fifty thousand entries. A code invented
      // here produces a document that stamps and misdescribes what was sold.
      const noCodes = {
        ...invoice,
        lineItems: [{ ...invoice.lineItems[0], fiscalCodes: null }],
      } as unknown as Invoice;

      expect(() => builder.build(input({ invoice: noCodes }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.mx.line_line_has_no_key_from' }),
      );
    });

    it('refuses a buyer named by a document other than a Mexican RFC, instead of writing it as one', () => {
      // Any number went into Receptor/@Rfc, a foreigner's tax id included (L-8b2).
      expect(() =>
        builder.build(input({ buyer: { ...buyer, identity: { taxId: '9001234567', document: { code: 'NIT', country: 'CO' } } } })),
      ).toThrow(expect.objectContaining({ messageKey: 'einvoicing.buyer_document_not_declared_for_regime' }));
    });

    it.each([
      ['el emisor sin RFC', { organization: { ...organization, taxId: null } as unknown as Organization }, 'einvoicing.mx.organization_has_no_rfc_cfdi_cannot'],
      ['el receptor sin RFC', { buyer: { ...buyer, identity: null, kind: null } }, 'einvoicing.mx.customer_customer_has_no_rfc_which'],
      ['sin lugar de expedición', { issuingPostalCode: '' }, 'einvoicing.mx.postal_code_place_issue_missing'],
      ['el receptor sin código postal', { buyer: { ...buyer, postalCode: null } }, 'einvoicing.mx.customer_customer_has_no_postal_code'],
    ])('refuses to build with %s', (_name, overrides, messageKey) => {
      expect(() => builder.build(input(overrides as Partial<CfdiBuildInput>))).toThrow(
        expect.objectContaining({ messageKey }),
      );
    });
  });

  /**
   * What a note relates to, which is the whole of what makes it a note.
   *
   * The builder wrote no `CfdiRelacionados` at all (audit FAC-INV-05 / MP-10). A CFDI de egreso
   * with no relation is a stamped expense document that credits nothing, and the SAT has no way to
   * know which sale it was meant to correct — so the credit is one the taxpayer cannot prove.
   */
  describe('the relation to the document it modifies', () => {
    const note = (type: InvoiceType, fiscalDocumentType: string, modifies = RELATED) =>
      builder.build(
        input({
          invoice: {
            ...invoice,
            type,
            fiscalDocumentType,
            adjustmentReason: type === InvoiceType.DEBIT_NOTE ? 'ADDITIONAL_CHARGES' : 'GOODS_RETURN',
          } as Invoice,
          modifies: { ...modifies, reasonCode: type === InvoiceType.DEBIT_NOTE ? '02' : '03' },
        }),
      );

    it('names the related comprobante by the UUID its PAC assigned', () => {
      const xml = note(InvoiceType.CREDIT_NOTE, 'E');

      expect(xml).toContain('<cfdi:CfdiRelacionados');
      expect(xml).toContain('UUID="5FB2822E-396D-4725-8521-CDC4BDD20CCF"');
    });

    it('states the relation the SAT’s catálogo gives for that kind of note', () => {
      // `03` devolución de mercancía on a credit note for returned goods…
      expect(note(InvoiceType.CREDIT_NOTE, 'E')).toContain('TipoRelacion="03"');
      // …and `02` nota de débito de los documentos relacionados on one that charges more, which is
      // an ingreso like any sale and is told apart from one only by this relation.
      const debit = note(InvoiceType.DEBIT_NOTE, 'I');
      expect(debit).toContain('TipoRelacion="02"');
      expect(debit).toContain('TipoDeComprobante="I"');
    });

    it('writes the relation before the issuer, where the schema and the cadena both put it', () => {
      const xml = note(InvoiceType.CREDIT_NOTE, 'E');

      expect(xml.indexOf('<cfdi:CfdiRelacionados')).toBeLessThan(xml.indexOf('<cfdi:Emisor'));
      // The cadena is projected in document order, so the relation is sealed in that order too: a
      // relation written after the issuer would be a schema error AND a seal the PAC recomputes
      // differently.
      const cadena = builder.cadenaOriginal(xml);
      expect(cadena.indexOf('5FB2822E-396D-4725-8521-CDC4BDD20CCF')).toBeLessThan(
        cadena.indexOf('AAA010101AAA'),
      );
    });

    it('refuses a note that relates to nothing, and an invoice needs no relation', () => {
      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: 'E' } as Invoice,
          }),
        ),
      ).toThrow(/note_must_name_the_document_it_modifies/);

      // An ordinary sale relates to nothing, and says nothing about relations.
      expect(builder.build(input())).not.toContain('CfdiRelacionados');
    });

    it('refuses a note whose related comprobante was never stamped', () => {
      // Without a UUID there is nothing the SAT could match: the original was never filed, and a
      // relation to a UUID that does not exist is rejected on stamping.
      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: 'E' } as Invoice,
            modifies: { ...RELATED, documentKey: null, authorityHandle: null },
          }),
        ),
      ).toThrow(/modified_document_has_no_authority_key/);
    });

    it('refuses a note whose reason its market publishes no relation for', () => {
      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: 'E' } as Invoice,
            modifies: { ...RELATED, reasonCode: null },
          }),
        ),
      ).toThrow(/adjustment_reason_has_no_authority_code/);
    });
  });

  describe('the seal', () => {
    let privateKeyPem: string;
    let certificatePem: string;

    beforeAll(() => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const forge = require('node-forge') as typeof import('node-forge');
      const cert = forge.pki.createCertificate();
      cert.publicKey = forge.pki.publicKeyFromPem(
        publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      );
      cert.serialNumber = '01';
      cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
      cert.validity.notAfter = new Date('2030-01-01T00:00:00Z');
      const attrs = [{ name: 'commonName', value: 'CSD DE PRUEBAS' }];
      cert.setSubject(attrs);
      cert.setIssuer(attrs);
      cert.sign(forge.pki.privateKeyFromPem(privateKeyPem), forge.md.sha256.create());
      certificatePem = forge.pki.certificateToPem(cert);
    });

    it('is verifiable against the cadena recomputed from the transmitted document', () => {
      const xml = builder.build(input());
      const cadena = builder.cadenaOriginal(xml);
      const sello = signatures.seal(cadena, { privateKeyPem, certificatePem });

      // Exactly what the PAC does: take the XML as transmitted, recompute the cadena, verify.
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(builder.cadenaOriginal(xml), 'utf8');
      verifier.end();
      expect(verifier.verify(certificatePem, Buffer.from(sello, 'base64'))).toBe(true);
    });

    it('is invalidated by any change to the document after sealing', () => {
      const xml = builder.build(input());
      const sello = signatures.seal(builder.cadenaOriginal(xml), { privateKeyPem, certificatePem });

      // A total edited after sealing. This is the whole reason the seal exists.
      const tampered = xml.replace('Total="1160.00"', 'Total="16.00"');

      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(builder.cadenaOriginal(tampered), 'utf8');
      verifier.end();
      expect(verifier.verify(certificatePem, Buffer.from(sello, 'base64'))).toBe(false);
    });

    it('builds the cadena in the delimited shape the SAT publishes', () => {
      const cadena = builder.cadenaOriginal(builder.build(input()));

      // `||` at each end, `|` between values, and no namespace declarations inside.
      expect(cadena.startsWith('||')).toBe(true);
      expect(cadena.endsWith('||')).toBe(true);
      expect(cadena).not.toContain('http://www.sat.gob.mx/cfd/4');
      expect(cadena).toContain('4.0');
      expect(cadena).toContain('AAA010101AAA');
      expect(cadena).toContain('1160.00');
    });

    it('leaves the seal itself out of the projection it is computed over', () => {
      // Otherwise the seal would have to sign itself, which cannot terminate.
      const xml = builder.build(input());
      const sealed = xml.replace('<cfdi:Comprobante ', '<cfdi:Comprobante Sello="ABC123" ');

      expect(builder.cadenaOriginal(sealed)).toBe(builder.cadenaOriginal(xml));
    });
  });
});
