import { SunatBuilder, SunatBuildInput } from './sunat.builder';
import { Invoice, InvoiceType } from '../../../invoices/entities/invoice.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import type { DocumentBuyer } from '../document-buyer';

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
    country: 'PE',
    legalName: 'SERVICIOS ANDINOS SAC',
    taxId: '20123456789',
  } as unknown as Organization;

  // The buyer as the invoice froze it (L-8b2): the builder states SUNAT's tipo `6` (RUC) from the
  // document recorded with the number, not from its length.
  const buyer: DocumentBuyer = {
    name: 'CLIENTE PERUANO SAC',
    identity: { taxId: '20987654321', document: { code: 'RUC', country: 'PE' } },
    kind: 'company',
    address: null,
    number: null,
    complement: null,
    district: null,
    localityCode: null,
    city: null,
    stateOrProvince: null,
    postalCode: null,
    country: 'PE',
    // What its market asks of a buyer beyond its document: nothing yet for this regime (L-8b3b).
    fiscalProfile: {},
  };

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
    buyer,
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
    // Catálogo 06: `6` RUC, `1` DNI, `7` pasaporte, `0` the foreign taxpayer's own document — read
    // from the catalogue, the number sent as recorded.
    const scheme = (code: string, taxId: string) => new RegExp(`<cbc:ID schemeID="${code}"[^>]*>${taxId}</cbc:ID>`);
    expect(builder.build(input()).xml).toMatch(scheme('6', '20987654321'));

    const named = (document: { code: string; country: string }, taxId: string) =>
      builder.build(input({ buyer: { ...buyer, identity: { taxId, document }, kind: 'individual' } })).xml;
    expect(named({ code: 'DNI', country: 'PE' }, '45678912')).toMatch(scheme('1', '45678912'));
    expect(named({ code: 'PASSPORT', country: 'XX' }, 'X1234567')).toMatch(scheme('7', 'X1234567'));
    // A Chilean RUT is the foreign buyer's tax document: `0`, DOC.TRIB.NO.DOM.SIN.RUC. It was `0` too
    // before, but for any document the builder could not name — a passport included (L-8b2).
    expect(named({ code: 'RUT', country: 'CL' }, '76.123.456-7')).toMatch(scheme('0', '76\\.123\\.456-7'));
  });

  it('refuses a buyer with no document rather than stating a code the catalogue does not declare for it', () => {
    // `0` is the foreign taxpayer's document, not «no document»: a buyer the document named by no
    // number went to SUNAT as a foreign taxpayer (L-8b2).
    expect(() => builder.build(input({ buyer: { ...buyer, identity: null, kind: null } }))).toThrow(
      expect.objectContaining({ messageKey: 'einvoicing.pe.buyer_document_required' }),
    );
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
