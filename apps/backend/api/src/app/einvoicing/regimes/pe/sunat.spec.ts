import { InvoiceType } from '@virtex/shared/types';
import { SunatBuilder, SunatBuildInput } from './sunat.builder';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { Customer } from '../../../customers/entities/customer.entity';

/**
 * Peru — comprobante de pago electrónico, SUNAT.
 *
 * The document's own name is what SUNAT checks first: `RUC-Tipo-Serie-Correlativo` is the file
 * name, the name inside the ZIP, and the identifier in every later exchange. It is rejected before
 * the document is read if it disagrees with the content, which is why the type is derived from the
 * series rather than chosen beside it.
 */
describe('SUNAT — comprobante de pago electrónico', () => {
  const builder = new SunatBuilder();

  const organization = {
    id: 'org-1',
    legalName: 'SERVICIOS ANDINOS SAC',
    taxId: '20123456789',
  } as unknown as Organization;

  const customer = {
    id: 'cus-1',
    companyName: 'CLIENTE PERUANO SAC',
    taxId: '20987654321',
    // The recorded catalogue code — the builder states SUNAT's tipo `6` (RUC) from this, not the length.
    identityDocumentTypeCode: 'RUC',
    identityDocumentCountry: 'PE',
  } as unknown as Customer;

  const invoice = {
    id: 'inv-1',
    invoiceNumber: 'FAC-9',
    // The AUTHORISED number, which is what the authority reads. `invoiceNumber` is this product's
    // own document sequence and carries no fiscal force: the builders used to read it, so a
    // document would have gone out numbered from the internal counter rather than from the range
    // the authority granted.
    fiscalNumber: 'F001-00000123',
    customerId: 'cus-1',
    issueDate: '2026-06-10',
    dueDate: '2026-07-10',
    currencyCode: 'PEN',
    subtotal: 1_000,
    taxedTotal: 1_000,
    tax: 180,
    total: 1_180,
    discountTotal: 0,
    type: InvoiceType.INVOICE,
    // What the market's numbering recorded at issuance (markets/<cc>/documents.ts).
    fiscalDocumentType: '01',
    fiscalSequence: 123,
    fiscalSeries: 'F001',
    lineItems: [
      {
        description: 'Consultoría',
        quantity: 1,
        price: 1_000,
        lineSubtotal: 1_000,
        taxableBase: 1_000,
        taxRate: 0.18,
        taxAmount: 180,
        discountAmount: 0,
        fiscalCodes: { unitCode: 'ZZ', codigoProducto: 'SRV-01' },
      },
    ],
  } as unknown as Invoice;

  const input = (overrides: Partial<SunatBuildInput> = {}): SunatBuildInput => ({
    invoice,
    organization,
    customer,
    series: 'F001',
    ...overrides,
  });

  it('names the document the way every later exchange refers to it', () => {
    const { documentName } = builder.build(input());

    // RUC — tipo — serie — correlativo, zero-padded to eight.
    expect(documentName).toBe('20123456789-01-F001-00000123');
  });

  it('writes the type the document was numbered as, and refuses a series that contradicts it', () => {
    // An `F` series is a factura and a `B` series a boleta. SUNAT rejects the submission before
    // reading the document when the two disagree, so a contradiction is refused by name.
    expect(builder.build(input({ series: 'F001' })).documentName).toContain('-01-');
    expect(builder.build(input({ series: 'B001', invoice: { ...invoice, fiscalDocumentType: '03' } as Invoice })).documentName).toContain('-03-');
    expect(() => builder.build(input({ series: 'B001' }))).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.pe.series_contradicts_document_type' }),
    );
    expect(
      builder.build(input({ invoice: { ...invoice, type: InvoiceType.CREDIT_NOTE, fiscalDocumentType: '07' } as Invoice }))
        .documentName,
    ).toContain('-07-');
  });

  it('builds a UBL 2.1 invoice with the SUNAT customisation', () => {
    const { xml } = builder.build(input());

    expect(xml).toContain('<cbc:UBLVersionID>2.1</cbc:UBLVersionID>');
    expect(xml).toContain('<cbc:CustomizationID>2.0</cbc:CustomizationID>');
    expect(xml).toContain('<cbc:ID>F001-00000123</cbc:ID>');
    expect(xml).toContain('<cbc:InvoiceTypeCode listID="0101">01</cbc:InvoiceTypeCode>');
  });

  it('states the IGV with its catalogue codes', () => {
    const { xml } = builder.build(input());

    // Catálogo 05: `1000` IGV, type `VAT`.
    expect(xml).toContain('<cbc:ID>1000</cbc:ID>');
    expect(xml).toContain('<cbc:Name>IGV</cbc:Name>');
    expect(xml).toContain('<cbc:TaxTypeCode>VAT</cbc:TaxTypeCode>');
    expect(xml).toContain('<cbc:Percent>18.00</cbc:Percent>');
    // Catálogo 07: `10` gravado, operación onerosa.
    expect(xml).toContain('<cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>');
  });

  it('states the price with tax included as the pricing reference', () => {
    const { xml } = builder.build(input());

    // SUNAT wants both: the net unit price and the value of the operation per unit.
    expect(xml).toContain('<cbc:PriceTypeCode>01</cbc:PriceTypeCode>');
    expect(xml).toContain('1180.00');
  });

  it('identifies the buyer by their recorded document type, not the length', () => {
    // Catálogo 06: `6` RUC, `1` DNI, `0` when none was stated — read from the catalogue.
    expect(builder.build(input()).xml).toContain('schemeID="6"');

    const withDni = builder.build(
      input({
        customer: {
          ...customer,
          taxId: '45678912',
          identityDocumentTypeCode: 'DNI',
        } as unknown as Customer,
      }),
    );
    expect(withDni.xml).toContain('schemeID="1"');
  });

  /**
   * A note is only intelligible beside the document it corrects, and SUNAT asks for both halves.
   *
   * The builder wrote neither (audit FAC-INV-05 / MP-10): no `DiscrepancyResponse` saying why and
   * no `BillingReference` saying which document, so the note was rejected or filed against nothing.
   */
  it('issues a credit note naming the document it corrects and the catálogo 09 reason', () => {
    const { xml } = builder.build(
      input({
        invoice: {
          ...invoice,
          type: InvoiceType.CREDIT_NOTE,
          fiscalDocumentType: '07',
          adjustmentReason: 'GOODS_RETURN',
          notes: 'Devolución total',
        } as Invoice,
        series: 'F001',
        modifies: {
          fiscalNumber: 'F001-00000123',
          documentType: '01',
          issueDate: '2026-06-10',
          documentKey: null,
          authorityHandle: null,
          sequence: 123,
          series: 'F001',
          reasonCode: '06',
          reasonText: 'Devolución total',
        },
      }),
    );

    expect(xml).toContain('<CreditNote');
    expect(xml).toContain('cac:CreditNoteLine');
    expect(xml).toContain('cbc:CreditedQuantity');
    // A note carries its reason's catalogue, not the document-type list.
    expect(xml).not.toContain('cbc:InvoiceTypeCode');
    expect(xml).toContain('<cbc:ReferenceID>F001-00000123</cbc:ReferenceID>');
    expect(xml).toContain('listName="Tipo de nota de credito"');
    expect(xml).toContain('>06</cbc:ResponseCode>');
    expect(xml).toContain('<cbc:Description>Devolución total</cbc:Description>');
    expect(xml).toContain('>01</cbc:DocumentTypeCode>');
  });

  it('issues a debit note as a DebitNote, which the regime wrote as an invoice', () => {
    const { xml } = builder.build(
      input({
        invoice: {
          ...invoice,
          type: InvoiceType.DEBIT_NOTE,
          fiscalDocumentType: '08',
          adjustmentReason: 'LATE_PAYMENT_INTEREST',
        } as Invoice,
        series: 'F001',
        modifies: {
          fiscalNumber: 'F001-00000123',
          documentType: '01',
          issueDate: '2026-06-10',
          documentKey: null,
          authorityHandle: null,
          sequence: 123,
          series: 'F001',
          reasonCode: '01',
          reasonText: null,
        },
      }),
    );

    expect(xml).toContain('<DebitNote');
    expect(xml).toContain('cac:DebitNoteLine');
    expect(xml).toContain('cbc:DebitedQuantity');
    expect(xml).toContain('listName="Tipo de nota de debito"');
    expect(xml).toContain('>01</cbc:ResponseCode>');
  });

  it('leaves the extension the signature goes into', () => {
    const { xml } = builder.build(input());

    expect(xml).toContain('ext:UBLExtensions');
    expect(xml).toContain('ext:ExtensionContent');
  });

  it.each([
    ['el emisor sin RUC', { organization: { ...organization, taxId: null } as unknown as Organization }, 'einvoicing.pe.organization_has_no_ruc_sunat_does'],
    ['sin serie', { series: '' }, 'einvoicing.pe.document_series_missing_f001_example'],
  ])('refuses to build with %s', (_name, overrides, messageKey) => {
    expect(() => builder.build(input(overrides as Partial<SunatBuildInput>))).toThrow(
      expect.objectContaining({ messageKey }),
    );
  });
});
