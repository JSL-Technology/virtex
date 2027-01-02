import * as crypto from 'crypto';
import { DianBuilder, DianBuildInput } from './dian.builder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import type { DocumentBuyer } from '../document-buyer';

/**
 * Colombia — factura electrónica DIAN, UBL 2.1.
 *
 * The CUFE is what these are mostly about. It is a SHA-384 over a fixed concatenation of the
 * invoice's own fields and the taxpayer's technical key, which the DIAN recomputes and compares:
 * an invoice whose CUFE does not reproduce is rejected however correct everything else is. So the
 * tests recompute it independently rather than asserting that some hash is present.
 */
describe('DIAN — factura electrónica', () => {
  const builder = new DianBuilder();

  // A Colombian issuer: every company is in a market (`FK_organizations_country`), and the builder
  // reads the buyer's document catalogue of the issuer's. The fixture said none, and the builder
  // filled in `'CO'` for it.
  const organization = {
    id: 'org-1',
    country: 'CO',
    legalName: 'COMERCIALIZADORA ANDINA SAS',
    taxId: '900123456-7',
    taxpayerKind: 'company',
  } as unknown as Organization;

  // The buyer as the invoice froze it (L-8b2): the document recorded with the number, and the kind
  // the buyer stated — a NIT is issued to companies and natural persons alike.
  const buyer: DocumentBuyer = {
    name: 'DISTRIBUIDORA DEL CARIBE SAS',
    identity: { taxId: '901654321-3', document: { code: 'NIT', country: 'CO' } },
    kind: 'company',
    address: null,
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: null,
    stateOrProvince: null,
    postalCode: null,
    country: 'CO',
    // What its RUT records, as the customer answered the market's buyer fields (L-8b3e): its
    // responsibilities, and the tax it is responsible for.
    fiscalProfile: { responsabilidadesFiscales: 'O-13,O-23', tributo: '01' },
  };

  const invoice = {
    id: 'inv-1',
    invoiceNumber: 'FAC-9',
    // The AUTHORISED number, which is what the authority reads. `invoiceNumber` is this product's
    // own document sequence and carries no fiscal force: the builders used to read it, so a
    // document would have gone out numbered from the internal counter rather than from the range
    // the authority granted.
    fiscalNumber: 'SETP990000001',
    customerId: 'cus-1',
    issueDate: '2026-06-10T09:30:00',
    currencyCode: 'COP',
    subtotal: 1_000_000,
    taxedTotal: 1_000_000,
    tax: 190_000,
    excise: 0,
    total: 1_190_000,
    type: InvoiceType.INVOICE,
    // What the market's numbering recorded at issuance (markets/<cc>/documents.ts).
    fiscalDocumentType: '01',
    fiscalSequence: 990000001,
    fiscalSeries: 'SETP',
    lineItems: [
      {
        description: 'Servicio de mantenimiento',
        quantity: 1,
        price: 1_000_000,
        lineSubtotal: 1_000_000,
        taxRate: 0.19,
        taxAmount: 190_000,
        fiscalCodes: { unspsc: '81111800', unitCode: 'EA' },
      },
    ],
  } as unknown as Invoice;

  const input = (overrides: Partial<DianBuildInput> = {}): DianBuildInput => ({
    invoice,
    organization,
    buyer,
    technicalKey: 'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
    environment: '2',
    // What the company's RUT records, as the adapter resolves it from its fiscal profile.
    issuer: { responsibilities: ['O-15'], taxScheme: { id: 'ZA', name: 'IVA e INC' } },
    resolution: {
      number: '18760000001',
      prefix: 'SETP',
      from: '990000000',
      to: '995000000',
      validUntil: '2027-06-10',
    },
    ...overrides,
  });

  describe('the CUFE', () => {
    it('reproduces the SHA-384 the DIAN recomputes', () => {
      const { cufe } = builder.build(input());

      // Recomputed here from the annex's own field order, independently of the builder: number,
      // date, time, subtotal, three tax slots with their values, total, both identifiers, the
      // technical key and the environment.
      const expected = crypto
        .createHash('sha384')
        .update(
          [
            'SETP990000001',
            '2026-06-10',
            '09:30:00-05:00',
            '1000000.00',
            '01',
            '190000.00',
            '04',
            '0.00',
            '03',
            '0.00',
            '1190000.00',
            '9001234567',
            '9016543213',
            'fc8eac422eba16e22ffd8c6f94b3f40a6e38162c',
            '2',
          ].join(''),
          'utf8',
        )
        .digest('hex');

      expect(cufe).toBe(expected);
      expect(cufe).toHaveLength(96);
    });

    it('writes a tax the invoice does not bear as zero rather than omitting it', () => {
      // Omitting a slot shifts every following field and produces a different hash. The DIAN then
      // rejects the document with a message about the CUFE and nothing else, which is a hard
      // failure to diagnose from the outside.
      const { cufe: withExcise } = builder.build(
        input({ invoice: { ...invoice, excise: 50_000 } as Invoice }),
      );
      const { cufe: withoutExcise } = builder.build(input());

      expect(withExcise).not.toBe(withoutExcise);
    });

    it('differs between the test and production environments', () => {
      // Deliberate: a document approved in testing must not be presentable as a production one.
      const test = builder.build(input({ environment: '2' })).cufe;
      const production = builder.build(input({ environment: '1' })).cufe;

      expect(test).not.toBe(production);
    });

    it('changes when any figure on the invoice changes', () => {
      const original = builder.build(input()).cufe;
      const altered = builder.build(
        input({ invoice: { ...invoice, total: 1_190_001 } as Invoice }),
      ).cufe;

      expect(altered).not.toBe(original);
    });
  });

  describe('the UBL document', () => {
    it('declares the DIAN profile and carries the CUFE', () => {
      const { xml, cufe } = builder.build(input());

      expect(xml).toContain('<cbc:UBLVersionID>2.1</cbc:UBLVersionID>');
      expect(xml).toContain('<cbc:ProfileID>DIAN 2.1</cbc:ProfileID>');
      expect(xml).toContain('<cbc:ProfileExecutionID>2</cbc:ProfileExecutionID>');
      expect(xml).toContain(`<cbc:UUID schemeName="CUFE-SHA384">${cufe}</cbc:UUID>`);
      expect(xml).toContain('<cbc:ID>SETP990000001</cbc:ID>');
    });

    it('carries the authorising resolution and its range', () => {
      // A Colombian invoice number is not free: the DIAN authorises a prefix and a numeric range
      // by resolution, and the document has to name the one it was drawn from.
      const { xml } = builder.build(input());

      expect(xml).toContain('<sts:InvoiceAuthorization>18760000001</sts:InvoiceAuthorization>');
      expect(xml).toContain('<sts:Prefix>SETP</sts:Prefix>');
      expect(xml).toContain('<sts:From>990000000</sts:From>');
      expect(xml).toContain('<sts:To>995000000</sts:To>');
    });

    it('states both parties with their NIT and its verification digit', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('COMERCIALIZADORA ANDINA SAS');
      expect(xml).toContain('DISTRIBUIDORA DEL CARIBE SAS');
      // The NIT's digits and its check digit travel in separate places.
      expect(xml).toContain('schemeID="7"');
      expect(xml).toContain('>900123456<');
    });

    describe('what each party declares of itself (L-8b3e)', () => {
      const partyOf = (xml: string, element: string) => xml.slice(xml.indexOf(`<cac:${element}>`), xml.indexOf(`</cac:${element}>`));

      it('states the responsibilities each party’s RUT records, separated by `;`, after its document', () => {
        const { xml } = builder.build(input());

        const supplier = partyOf(xml, 'AccountingSupplierParty');
        const customer = partyOf(xml, 'AccountingCustomerParty');
        // FAJ26 (issuer, 1..1) and FAK26 (buyer): each its own, where none was written.
        expect(supplier).toContain('<cbc:TaxLevelCode>O-15</cbc:TaxLevelCode>');
        expect(customer).toContain('<cbc:TaxLevelCode>O-13;O-23</cbc:TaxLevelCode>');
        // Inside cac:PartyTaxScheme, between cbc:CompanyID and cac:TaxScheme, as the annex orders it.
        expect(customer.indexOf('<cbc:CompanyID')).toBeLessThan(customer.indexOf('<cbc:TaxLevelCode>'));
        expect(customer.indexOf('<cbc:TaxLevelCode>')).toBeLessThan(customer.indexOf('<cac:TaxScheme>'));
      });

      it('states the tax each party is responsible for, with the name table 13.2.6.2 gives its code', () => {
        const { xml } = builder.build(input({ buyer: { ...buyer, fiscalProfile: { responsabilidadesFiscales: 'R-99-PN', tributo: 'ZZ' } } }));

        // The issuer's and the buyer's own, where both were written `01 IVA`.
        expect(partyOf(xml, 'AccountingSupplierParty')).toMatch(/<cac:TaxScheme>\s*<cbc:ID>ZA<\/cbc:ID>\s*<cbc:Name>IVA e INC<\/cbc:Name>/);
        const customer = partyOf(xml, 'AccountingCustomerParty');
        expect(customer).toContain('<cbc:TaxLevelCode>R-99-PN</cbc:TaxLevelCode>');
        expect(customer).toMatch(/<cac:TaxScheme>\s*<cbc:ID>ZZ<\/cbc:ID>\s*<cbc:Name>No aplica<\/cbc:Name>/);
      });

      it.each([
        ['has not answered', {}, 'invoices.buyer_fiscal_field_missing', 'Responsabilidades fiscales'],
        ['states no tax scheme', { responsabilidadesFiscales: 'O-13' }, 'invoices.buyer_fiscal_field_missing', 'Tributo del que es responsable'],
        ['states «No aplica – Otros» beside another responsibility', { responsabilidadesFiscales: 'O-13,R-99-PN', tributo: '01' }, 'invoices.buyer_fiscal_field_invalid', 'Responsabilidades fiscales'],
        ['states a tax scheme outside the table', { responsabilidadesFiscales: 'O-13', tributo: '03' }, 'invoices.buyer_fiscal_field_invalid', 'Tributo del que es responsable'],
      ])('refuses a buyer that %s, naming the field, and writes no default in its place', (_case, fiscalProfile, messageKey, field) => {
        expect(() => builder.build(input({ buyer: { ...buyer, fiscalProfile } }))).toThrow(
          expect.objectContaining({ messageKey, params: { field, authority: 'DIAN' } }),
        );
      });
    });

    it('states a natural-person buyer by their cédula, not as a NIT, keeping every digit', () => {
      const { xml } = builder.build(
        input({
          buyer: {
            ...buyer,
            name: 'JUAN PÉREZ GÓMEZ',
            identity: { taxId: '1020304050', document: { code: 'CC', country: 'CO' } },
            kind: 'individual',
          },
        }),
      );

      // Tipo de documento 13 (cédula de ciudadanía), persona natural (2), and — unlike a NIT — no
      // verification digit is split off, so all ten digits survive. Hardcoding `31`/`2` declared
      // this buyer a NIT-holding natural person and stripped the cédula's last digit (H-06).
      expect(xml).toContain('schemeName="13"');
      expect(xml).toContain('>1020304050<');
      expect(xml).toContain('<cbc:AdditionalAccountID>2</cbc:AdditionalAccountID>');
    });

    it('states a passport buyer as tipo 41, alphanumeric, from the catalogue', () => {
      const { xml } = builder.build(
        input({
          buyer: {
            ...buyer,
            name: 'MARY SMITH',
            identity: { taxId: 'X1234567', document: { code: 'PASSPORT', country: 'XX' } },
            kind: 'individual',
          },
        }),
      );

      expect(xml).toContain('schemeName="41"');
      expect(xml).toContain('>X1234567<');
    });

    it('states a buyer named by another country\'s tax document as tipo 50, NIT de otro país', () => {
      // A Dominican RNC went as `31`, a Colombian NIT, its last digit split off as a check digit (L-8b2).
      const { xml } = builder.build(
        input({
          buyer: {
            ...buyer,
            name: 'COMERCIAL QUISQUEYA SRL',
            identity: { taxId: '131246796', document: { code: 'RNC', country: 'DO' } },
          },
        }),
      );

      expect(xml).toContain('schemeName="50"');
      expect(xml).not.toContain('schemeName="31">13124679<');
    });

    it('states a natural person holding a NIT as persona natural, a withholding agent included', () => {
      // It was `1` whenever the classification was not INDIVIDUAL: a natural person the DIAN
      // designated a withholding agent was declared a company (L-8b2).
      const { xml } = builder.build(input({ buyer: { ...buyer, name: 'ANA RÍOS', kind: 'individual' } }));

      expect(xml).toContain('schemeName="31"');
      expect(xml).toMatch(/<cac:AccountingCustomerParty>\s*<cbc:AdditionalAccountID>2<\/cbc:AdditionalAccountID>/);
    });

    it('states the issuer as the kind it registered, a natural person obligado included', () => {
      // It was `1` for every issuer: a natural person registered with the DIAN signed as a
      // juridical one (L-8b3a).
      const supplier = (xml: string) => /<cac:AccountingSupplierParty>\s*<cbc:AdditionalAccountID>(\d)<\/cbc:AdditionalAccountID>/.exec(xml)?.[1];

      expect(supplier(builder.build(input()).xml)).toBe('1');
      expect(
        supplier(builder.build(input({ organization: { ...organization, legalName: 'ANA RÍOS', taxpayerKind: 'individual' } as Organization })).xml),
      ).toBe('2');
    });

    it('refuses an issuer whose kind is not stated', () => {
      expect(() => builder.build(input({ organization: { ...organization, taxpayerKind: null } as Organization }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.issuer_kind_unknown' }),
      );
    });

    it('refuses a buyer whose kind the document does not state, and a document the DIAN gives no code', () => {
      expect(() => builder.build(input({ buyer: { ...buyer, kind: null } }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.buyer_kind_unknown' }),
      );
      expect(() =>
        builder.build(
          input({ buyer: { ...buyer, identity: { taxId: '123', document: { code: 'NOT_A_DOCUMENT', country: 'CO' } } } }),
        ),
      ).toThrow(expect.objectContaining({ messageKey: 'einvoicing.buyer_document_not_declared_for_regime' }));
    });

    it('states the IVA with its base, its rate and its amount', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('<cbc:TaxableAmount currencyID="COP">1000000.00</cbc:TaxableAmount>');
      expect(xml).toContain('<cbc:TaxAmount currencyID="COP">190000.00</cbc:TaxAmount>');
      expect(xml).toContain('<cbc:Percent>19.00</cbc:Percent>');
      expect(xml).toContain('<cbc:Name>IVA</cbc:Name>');
    });

    /**
     * A note is its own UBL document, and it is only intelligible beside the one it corrects.
     *
     * The builder wrote notes as an `Invoice` carrying a note's type code, with no reference to the
     * document corrected and no concepto for why (audit FAC-INV-05 / MP-10): the DIAN either
     * rejects that or files a credit against nothing, and a credit the authority never tied to its
     * invoice is a credit the taxpayer cannot prove.
     */
    it('issues a credit note as its own UBL document, naming what it corrects and why', () => {
      const { xml } = builder.build(
        input({
          invoice: {
            ...invoice,
            type: InvoiceType.CREDIT_NOTE,
            fiscalDocumentType: '91',
            adjustmentReason: 'GOODS_RETURN',
            notes: 'Devolución de dos unidades',
          } as Invoice,
          modifies: {
            fiscalNumber: 'SETP990000001',
            documentType: '01',
            issueDate: '2026-06-10',
            documentKey: 'a'.repeat(96),
            authorityHandle: null,
            sequence: 1,
            series: 'SETP99',
            reasonCode: '1',
            reasonText: 'Devolución de dos unidades',
          },
        }),
      );

      expect(xml).toContain('<CreditNote');
      expect(xml).toContain('urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2');
      expect(xml).toContain('<cbc:CreditNoteTypeCode>91</cbc:CreditNoteTypeCode>');
      expect(xml).toContain('<cac:CreditNoteLine>');
      expect(xml).toContain('<cbc:CreditedQuantity unitCode="EA">1</cbc:CreditedQuantity>');
      // Why: the DIAN's concepto de corrección, from the market's own table.
      expect(xml).toContain('<cbc:ResponseCode>1</cbc:ResponseCode>');
      expect(xml).toContain('<cbc:Description>Devolución de dos unidades</cbc:Description>');
      // Which: the authorised number and the CUFE the DIAN computed for it.
      expect(xml).toContain('<cac:BillingReference>');
      expect(xml).toContain(`<cbc:UUID schemeName="CUFE-SHA384">${'a'.repeat(96)}</cbc:UUID>`);
      expect(xml).toContain('<cbc:IssueDate>2026-06-10</cbc:IssueDate>');
    });

    it('issues a debit note as a DebitNote, which the regime refused to write at all', () => {
      const { xml } = builder.build(
        input({
          invoice: {
            ...invoice,
            type: InvoiceType.DEBIT_NOTE,
            fiscalDocumentType: '92',
            adjustmentReason: 'LATE_PAYMENT_INTEREST',
          } as Invoice,
          modifies: {
            fiscalNumber: 'SETP990000001',
            documentType: '01',
            issueDate: '2026-06-10',
            documentKey: null,
            authorityHandle: null,
            sequence: 1,
            series: 'SETP99',
            reasonCode: '1',
            reasonText: null,
          },
        }),
      );

      expect(xml).toContain('<DebitNote');
      expect(xml).toContain('<cbc:DebitNoteTypeCode>92</cbc:DebitNoteTypeCode>');
      expect(xml).toContain('<cac:DebitNoteLine>');
      expect(xml).toContain('<cbc:DebitedQuantity unitCode="EA">1</cbc:DebitedQuantity>');
      expect(xml).toContain('<cbc:ReferenceID>SETP990000001</cbc:ReferenceID>');
      // No CUFE recorded for the referenced invoice: the reference carries none rather than
      // something that is not a CUFE. (The note's OWN CUFE is a different element, always present.)
      const reference = /<cac:InvoiceDocumentReference>.*?<\/cac:InvoiceDocumentReference>/.exec(xml)?.[0] ?? '';
      expect(reference).toContain('<cbc:ID>SETP990000001</cbc:ID>');
      expect(reference).not.toContain('cbc:UUID');
    });

    it('refuses a note whose reason its market publishes no concepto for', () => {
      expect(() =>
        builder.build(
          input({
            invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '91' } as Invoice,
            modifies: {
              fiscalNumber: 'SETP990000001',
              documentType: '01',
              issueDate: '2026-06-10',
              documentKey: null,
              authorityHandle: null,
              sequence: 1,
              series: 'SETP99',
              reasonCode: null,
              reasonText: null,
            },
          }),
        ),
      ).toThrow(/adjustment_reason_has_no_authority_code/);
    });

    it('carries the UNSPSC code the product declares', () => {
      const { xml } = builder.build(input());

      expect(xml).toContain('81111800');
      expect(xml).toContain('unitCode="EA"');
    });

    it('leaves an extension slot for the signature', () => {
      // XAdES goes inside a `UBLExtension`, and the DIAN's own extension occupies the first one.
      const { xml } = builder.build(input());

      expect(xml).toContain('sts:DianExtensions');
      expect((xml.match(/<ext:UBLExtension>/g) ?? []).length).toBe(2);
    });

    it.each([
      ['el emisor sin NIT', { organization: { ...organization, taxId: null } as unknown as Organization }, 'einvoicing.co.organization_has_no_nit_electronic_invoice'],
      ['el receptor sin documento', { buyer: { ...buyer, identity: null, kind: null } }, 'einvoicing.co.customer_customer_has_no_identification_document'],
      ['sin clave técnica', { technicalKey: '' }, 'einvoicing.co.invoicing_resolution_technical_key_missing_cufe'],
    ])('refuses to build with %s', (_name, overrides, messageKey) => {
      expect(() => builder.build(input(overrides as Partial<DianBuildInput>))).toThrow(
        expect.objectContaining({ messageKey }),
      );
    });
  });
});
