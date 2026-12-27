import { EntityManager } from 'typeorm';
import { Invoice, InvoiceType, PaymentMethod } from '../../../invoices/entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from '../../../invoices/entities/invoice-line-item.entity';
import { DgiiRegimeAdapter } from './dgii.adapter';
import { dgiiBuyerIdentification, dgiiCountryName } from './dgii-buyer';
import { EcfXmlBuilderService } from './ecf-xml-builder.service';
import { EcfValidationError, EcfValidatorService } from './ecf-validator.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';

/**
 * A buyer without a Dominican RNC or cédula, as the comprobante names them (QA 2026-12-19, QA-04).
 *
 * QA could not issue a single export to a foreign buyer: Acme Imports LLC, identified by passport
 * `X1234567`, went to the DGII as `RNCComprador` `1234567` — the adapter stripped every identifier
 * to its digits — and the XSD refused it; Global Trade GmbH had no way to record its German tax
 * number at all. Built here by the real adapter, builder and libxml2 against the DGII's own XSD.
 */
describe('a foreign buyer on the e-CF (QA-04)', () => {
  const organization = {
    id: 'org-1',
    legalName: 'Exportadora Caribe SRL',
    taxId: '131190316',
    address: 'Av. 27 de Febrero 100',
    timezone: 'America/Santo_Domingo',
    country: 'DO',
    fiscalProfile: { tipoIngreso: '01' },
  };

  const manager = {
    findOne: jest.fn(async (entity: unknown) => {
      const name = typeof entity === 'function' ? entity.name : String(entity);
      if (name === 'Organization') return organization;
      if (name === 'OrganizationSettings') return { baseCurrency: 'DOP' };
      return null;
    }),
    query: jest.fn(async () => [
      { rate: '18.00', in_force: true },
      { rate: '16.00', in_force: true },
      { rate: '0.00', in_force: true },
    ]),
  } as unknown as EntityManager;

  const adapter = new DgiiRegimeAdapter(
    {} as never,
    {} as never,
    new EcfXmlBuilderService(),
    new EcfValidatorService(),
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new DgiiSchemaValidatorService(),
  );

  /** An export in dollars, zero-rated, as QA issued it to Acme Imports LLC. */
  const exportTo = (buyer: Partial<Invoice>, type = 'E46', customer?: Record<string, unknown>): Invoice => {
    const invoice = new Invoice();
    Object.assign(invoice, {
      id: 'inv-46',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      consideration: 'ONEROUS',
      invoiceNumber: 'FAC-46',
      fiscalNumber: `${type}0000000001`,
      fiscalDocumentType: type,
      fiscalNumberExpiresAt: '2027-12-31',
      fiscalAttributes: { tipoIngreso: '01' },
      customerName: 'Acme Imports LLC',
      customerAddress: '100 Main St, Miami FL',
      customerTaxId: 'X1234567',
      customerTaxIdType: 'PASSPORT',
      customerTaxIdCountry: 'XX',
      customerCountry: 'US',
      customer,
      issueDate: '2026-12-19',
      dueDate: '2026-12-19',
      paymentMethod: PaymentMethod.BANK_TRANSFER,
      currencyCode: 'USD',
      exchangeRate: 58.5,
      tax: 0,
      total: 350,
      serviceCharge: 0,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      ...buyer,
    });
    const line = new InvoiceLineItem();
    Object.assign(line, {
      sortOrder: 0, description: 'Cacao en grano', isService: false, quantity: 100, price: 3.5,
      discountAmount: 0, documentDiscountAmount: 0, taxableBase: 350, taxRate: 0,
      taxTreatment: TaxTreatment.ZERO_RATED, taxAmount: 0, exciseAmount: 0,
    });
    invoice.lineItems = [line];
    return invoice;
  };

  const xmlOf = async (invoice: Invoice) =>
    (await adapter.build({ invoice, organizationId: 'org-1', manager, attempt: 1 })).payload;
  /** The validation refusal a build ends in; fails the test if it built. */
  const refusalOf = async (invoice: Invoice): Promise<string[]> => {
    const caught: unknown = await xmlOf(invoice).then(() => null, (error: unknown) => error);
    expect(caught).toBeInstanceOf(EcfValidationError);
    return (caught as EcfValidationError).issues.map((issue) => issue.messageKey);
  };
  const tag = (xml: string, name: string): string | null => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;

  it('identifies a buyer by passport as IdentificadorExtranjero, with their country, and the XSD accepts it', async () => {
    const xml = await xmlOf(exportTo({}));
    expect(tag(xml, 'IdentificadorExtranjero')).toBe('X1234567');
    expect(xml).not.toContain('<RNCComprador>');
    expect(tag(xml, 'PaisComprador')).toBe('Estados Unidos');
    expect(tag(xml, 'RazonSocialComprador')).toBe('Acme Imports LLC');
  });

  it('identifies a foreign company by its own country’s tax number', async () => {
    const xml = await xmlOf(
      exportTo({
        customerName: 'Global Trade GmbH',
        customerTaxId: 'DE123456789',
        customerTaxIdType: 'FOREIGN_TAX_ID',
        customerTaxIdCountry: 'XX',
        customerCountry: 'DE',
      }),
    );
    expect(tag(xml, 'IdentificadorExtranjero')).toBe('DE123456789');
    expect(tag(xml, 'PaisComprador')).toBe('Alemania');
    expect(xml).not.toContain('<RNCComprador>');
  });

  it('names the buyer the document froze, never the customer as edited since (L-8b)', async () => {
    // The customer record now holds a Dominican RNC; the invoice was drafted to their passport.
    const xml = await xmlOf(
      exportTo(
        { customerTaxId: 'X1234567', customerTaxIdType: 'PASSPORT', customerTaxIdCountry: 'XX', customerCountry: 'US', customerName: 'John Doe' },
        'E46',
        { taxId: '131246796', identityDocumentTypeCode: 'RNC', identityDocumentCountry: 'DO', country: 'DO', companyName: 'Otra SRL' },
      ),
    );
    expect(tag(xml, 'IdentificadorExtranjero')).toBe('X1234567');
    expect(tag(xml, 'PaisComprador')).toBe('Estados Unidos');
    expect(tag(xml, 'RazonSocialComprador')).toBe('John Doe');
    expect(xml).not.toContain('<RNCComprador>');
    // A foreign tax number made of digits is no RNC: the document says so, not its shape.
    const digits = await xmlOf(
      exportTo({ customerTaxId: '123456789', customerTaxIdType: 'FOREIGN_TAX_ID', customerTaxIdCountry: 'XX', customerCountry: 'US' }, 'E46'),
    );
    expect(tag(digits, 'IdentificadorExtranjero')).toBe('123456789');
    expect(digits).not.toContain('<RNCComprador>');
  });

  it('a Dominican buyer is still an RNC, in digits', async () => {
    const xml = await xmlOf(
      exportTo({ customerName: 'Zona Franca SRL', customerTaxId: '101234563', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO', customerCountry: 'DO' }),
    );
    expect(tag(xml, 'RNCComprador')).toBe('101234563');
    expect(xml).not.toContain('<IdentificadorExtranjero>');
  });

  it('refuses, before any XML, a foreign buyer on a type whose schema identifies the buyer only by RNC', async () => {
    const keys = await refusalOf(exportTo({ currencyCode: 'DOP', exchangeRate: 1 }, 'E31'));
    expect(keys).toContain('einvoicing.do.foreign_buyer_not_on_type');
    // One cause, said once: not also «a 31 requires the buyer's RNC».
    expect(keys).not.toContain('einvoicing.do.buyer_tax_id_required_for_type');
  });

  it('never cuts an identifier longer than the schema holds: it is refused', async () => {
    expect(await refusalOf(exportTo({ customerTaxId: 'A12345678901234567890', customerTaxIdType: 'PASSPORT' }))).toContain(
      'einvoicing.do.foreign_buyer_id_too_long',
    );
  });

  it('an export with no identifier at all says where to record one', async () => {
    expect(
      await refusalOf(exportTo({ customerName: 'Global Trade GmbH', customerTaxId: null, customerTaxIdType: null, customerTaxIdCountry: null })),
    ).toEqual(['einvoicing.do.export_document_requires_foreign_buyer_identified']);
  });

  describe('the rule, alone', () => {
    it('reads the document the number is: a Dominican one in digits, any other as it was keyed', () => {
      expect(dgiiBuyerIdentification({ taxId: '001-1234567-8', documentType: 'CEDULA', documentCountry: 'DO' })).toEqual({ rnc: '00112345678' });
      expect(dgiiBuyerIdentification({ taxId: '131-19031-6', documentType: 'RNC', documentCountry: 'DO' })).toEqual({ rnc: '131190316' });
      expect(dgiiBuyerIdentification({ taxId: '123456789', documentType: 'PASSPORT', documentCountry: 'XX' })).toEqual({ identificadorExtranjero: '123456789' });
      expect(dgiiBuyerIdentification({ taxId: 'x-123 456', documentType: 'PASSPORT', documentCountry: 'XX' })).toEqual({ identificadorExtranjero: 'X123456' });
      expect(dgiiBuyerIdentification(null)).toEqual({});
    });

    it('names a country only as the schema’s letters-only type takes it', () => {
      expect(dgiiCountryName('us')).toBe('Estados Unidos');
      expect(dgiiCountryName('XX')).toBeNull();
      expect(dgiiCountryName('ZZ')).toBeNull();
      // «RAE de Hong Kong (China)» ends in a parenthesis, which Alfa60Type refuses.
      expect(dgiiCountryName('HK')).toBeNull();
      expect(dgiiCountryName('Estados Unidos')).toBeNull();
    });
  });
});
