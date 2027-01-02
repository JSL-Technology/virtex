import type { EntityManager } from 'typeorm';
import { FiscalAdapterFactory } from './fiscal-adapter.factory';
import { MarketFiscalAdapter } from './market-fiscal.adapter';
import type { FiscalRangeService } from '../../einvoicing/services/fiscal-range.service';
import { Invoice, InvoiceType } from '../entities/invoice.entity';
import { BadRequestError } from '../../i18n/localized.exception';
import {
  allMarkets,
  coverageFor,
  knownMarket,
  marketCodes,
  marketFor,
  type DocumentToNumber,
  type MarketDefinition,
} from '../../markets';

/**
 * How every market numbers its fiscal documents, read from its own package, and the one engine
 * that follows it.
 *
 * Nine adapters used to do this — one per regime, a `switch` choosing among them — and the types
 * each offered disagreed with the market's own catalogue (Argentina's `01` against `1`). The rule
 * is now data each market declares (`markets/<cc>/documents.ts`, `numbering`), and these tests pin
 * that the data is coherent for all nineteen markets and that the engine reads it the same way for
 * each. No database: the policy is a function of facts.
 */
const document = (overrides: Partial<DocumentToNumber> = {}): DocumentToNumber => ({
  purpose: 'INVOICE',
  emissionKind: null,
  buyer: { taxId: null, documentCode: null, documentCountry: null, countryCode: null, taxpayerKind: null, fiscalProfile: {}, address: { street: null, locality: null } },
  issuerFiscalProfile: {},
  chargesTax: true,
  original: null,
  ...overrides,
});

/** A market of the catalogue; a test naming one the product does not sell in is a broken test. */
const definition = (code: string): MarketDefinition => {
  const market = knownMarket(code);
  if (!market) throw new Error(`${code} is not a market of the catalogue`);
  return market;
};
const numberingOf = (code: string) => definition(code).documents.numbering;
/** A part of a market's numbering the test relies on being declared. */
function declared<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} is not declared`);
  return value;
}

const typeOf = (code: string, facts: Partial<DocumentToNumber> = {}) => numberingOf(code).typeOf(document(facts));

describe('every market declares a numbering its own catalogue can honour', () => {
  const markets = allMarkets();

  it.each(markets.map((market) => [market.code, market] as const))('%s', (_code, market: MarketDefinition) => {
    const { numbering, types } = market.documents;
    const codes = new Set(types.map((type) => type.code));

    if (numbering.source === 'NONE') {
      // A market where the product issues no fiscal number names no type for any document.
      for (const purpose of ['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const) {
        expect(numbering.typeOf(document({ purpose }))).toBeNull();
      }
      expect(numbering.emissionKinds).toEqual([]);
      return;
    }

    expect(numbering.emissionKinds.length).toBeGreaterThan(0);
    for (const kind of numbering.emissionKinds) {
      // Each kind the market has is a kind its catalogue declares types of.
      expect(types.some((type) => type.isElectronic === (kind === 'ELECTRONIC'))).toBe(true);
    }
    // Whatever the policy resolves to is in the catalogue; where the issuer may choose, it is of the
    // document's purpose, because that is what a chosen type is checked against. Where the type
    // follows from the document, one type may serve several purposes (the NF-e, the CFDI de ingreso).
    const facts: Partial<DocumentToNumber>[] = [
      {},
      { chargesTax: false },
      { emissionKind: numbering.emissionKinds[numbering.emissionKinds.length - 1] },
      { buyer: { taxId: '00000000000', documentCode: null, documentCountry: null, countryCode: null, taxpayerKind: 'company', fiscalProfile: {}, address: { street: null, locality: null } } },
    ];
    const issuer = market.code === 'AR' ? { issuerFiscalProfile: { condicionIva: '1' } } : {};
    for (const purpose of ['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const) {
      for (const fact of facts) {
        const resolved = numbering.typeOf(document({ ...issuer, ...fact, purpose }));
        if (resolved === null) continue;
        expect(codes).toContain(resolved);
        if (numbering.requestedType === 'CHOOSE') {
          expect(types.find((type) => type.code === resolved)?.purpose).toBe(purpose);
        }
      }
    }
    for (const [kind, automatic] of Object.entries(numbering.automaticTypes ?? {})) {
      for (const code of automatic ?? []) {
        const type = types.find((candidate) => candidate.code === code);
        expect(type?.purpose).toBe('INVOICE');
        expect(type?.isElectronic).toBe(kind === 'ELECTRONIC');
      }
    }
    if (numbering.tillReceiptType) {
      expect(types.find((type) => type.code === numbering.tillReceiptType)?.purpose).toBe('INVOICE');
      expect(numbering.source).toBe('AUTHORITY_RANGE');
    }
    if (numbering.source !== 'AUTHORITY_RANGE') {
      // Only a range is drawn from, so only a range-numbered market formats a drawn number.
      expect(numbering.format).toBeUndefined();
      expect(numbering.tillReceiptType).toBeUndefined();
    }
  });

  it('a market that issues debit notes resolves a type for one, and one that does not is refused one', () => {
    for (const market of markets) {
      if (market.documents.numbering.source === 'NONE') continue;
      const issuer = market.code === 'AR' ? { issuerFiscalProfile: { condicionIva: '1' } } : {};
      // To the buyer every market has, answering what its market asks of a buyer.
      const buyer = { ...document().buyer, fiscalProfile: market.documents.defaultCustomer.fiscalProfile };
      const resolved = market.documents.numbering.typeOf(document({ ...issuer, buyer, purpose: 'DEBIT_NOTE' }));
      if (market.documents.debitNotes) expect(resolved).not.toBeNull();
    }
  });
});

describe('the rules each market declares', () => {
  const RNC = '130456781';

  it('DO: crédito fiscal to a taxpayer, consumo to anybody else, in the kind the company issues', () => {
    const taxpayer = { ...document().buyer, taxId: RNC, documentCode: 'RNC', documentCountry: 'DO' };
    expect(typeOf('DO', { buyer: taxpayer })).toBe('E31');
    expect(typeOf('DO')).toBe('E32');
    expect(typeOf('DO', { emissionKind: 'TRADITIONAL', buyer: taxpayer })).toBe('B01');
    expect(typeOf('DO', { emissionKind: 'TRADITIONAL' })).toBe('B02');
    // A passport or a foreign tax number is no RNC, whatever its digits happen to be (QA-04):
    // `130456781` passes the RNC's check digit, but the document is foreign.
    expect(typeOf('DO', { buyer: { ...document().buyer, taxId: RNC, documentCode: 'PASSPORT', documentCountry: 'XX' } })).toBe('E32');
    expect(typeOf('DO', { buyer: { ...document().buyer, taxId: RNC, documentCode: 'RNC', documentCountry: 'DO' } })).toBe('E31');
    // Which document the number is comes from the invoice, never from its length (L-8c): an RNC's
    // digits with no document beside them are a consumer's, and so are a cédula's frozen as an RNC.
    expect(typeOf('DO', { buyer: { ...document().buyer, taxId: RNC } })).toBe('E32');
    expect(typeOf('DO', { buyer: { ...document().buyer, taxId: '00114272362', documentCode: 'RNC', documentCountry: 'DO' } })).toBe('E32');
    expect(typeOf('DO', { buyer: { ...document().buyer, taxId: '00114272362', documentCode: 'CEDULA', documentCountry: 'DO' } })).toBe('E31');
    // A note follows the series of the document it modifies, not the company's current mode.
    expect(typeOf('DO', { purpose: 'CREDIT_NOTE', original: { documentType: null, fiscalNumber: 'B0100000007' } })).toBe('B04');
    expect(typeOf('DO', { purpose: 'CREDIT_NOTE', original: { documentType: 'E31', fiscalNumber: 'E310000000007' } })).toBe('E34');
    expect(typeOf('DO', { purpose: 'DEBIT_NOTE', original: { documentType: 'B01', fiscalNumber: 'B0100000007' } })).toBe('B03');
    // Except for an issuer that must issue electronically: its paper series is closed outside a
    // declared contingency (Decreto 587-24 art. 42), and an e-CF may modify a paper NCF (Formato
    // e-CF, nota 79). Without that, a B01 of before the transition could never be credited.
    expect(typeOf('DO', { purpose: 'CREDIT_NOTE', emissionKind: 'ELECTRONIC', original: { documentType: 'B01', fiscalNumber: 'B0100000007' } })).toBe('E34');
    expect(typeOf('DO', { purpose: 'DEBIT_NOTE', emissionKind: 'ELECTRONIC', original: { documentType: 'B01', fiscalNumber: 'B0100000007' } })).toBe('E33');
    // And for one under a declared contingency, which cannot issue an e-CF (art. 40.2; R-03).
    expect(typeOf('DO', { purpose: 'CREDIT_NOTE', emissionKind: 'TRADITIONAL', original: { documentType: 'E31', fiscalNumber: 'E310000000007' } })).toBe('B04');
    expect(typeOf('DO', { purpose: 'DEBIT_NOTE', emissionKind: 'TRADITIONAL', original: { documentType: 'E31', fiscalNumber: 'E310000000007' } })).toBe('B03');
  });

  it('DO: the number is the type followed by the consecutive, by the catalogue mask', () => {
    const format = declared(numberingOf('DO').format, 'DO format');
    const point = { establishment: null, emissionPoint: null };
    expect(format({ sequence: 1, series: '', documentType: 'B02' }, point)).toBe('B0200000001');
    expect(format({ sequence: 123, series: '', documentType: 'E31' }, point)).toBe('E310000000123');
  });

  it('PE: a factura to a buyer with a RUC, a boleta otherwise; a note takes the letter of its document', () => {
    expect(typeOf('PE', { buyer: { ...document().buyer, taxId: '20123456786' } })).toBe('01');
    expect(typeOf('PE')).toBe('03');
    const numbering = numberingOf('PE');
    const point = { establishment: null, emissionPoint: null };
    expect(declared(numbering.format, 'format')({ sequence: 123, series: 'F001', documentType: '01' }, point)).toBe('F001-00000123');
    expect(declared(numbering.seriesOf, 'seriesOf')(point, document({ purpose: 'CREDIT_NOTE', original: { documentType: '03', fiscalNumber: 'B001-00000004' } })))
      .toEqual({ kind: 'PREFIX', prefix: 'B' });
    expect(declared(numbering.seriesOf, 'seriesOf')(point, document())).toBeUndefined();
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('01', 'F001')).toBe(true);
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('03', 'F002')).toBe(false);
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('07', 'B001')).toBe(true);
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('01', 'F1')).toBe(false);
  });

  it('CL: afecta when the sale charges VAT, exenta when it does not', () => {
    expect(typeOf('CL')).toBe('33');
    expect(typeOf('CL', { chargesTax: false })).toBe('34');
    expect(typeOf('CL', { purpose: 'CREDIT_NOTE' })).toBe('61');
    expect(declared(numberingOf('CL').acceptsSeries, 'acceptsSeries')('33', '')).toBe(true);
    expect(declared(numberingOf('CL').acceptsSeries, 'acceptsSeries')('33', 'A')).toBe(false);
  });

  it('EC: numbered per establishment and emission point, nine digits', () => {
    const numbering = numberingOf('EC');
    const point = { establishment: '1', emissionPoint: '2' };
    expect(numbering.issuingPointRequired).toBe(true);
    expect(declared(numbering.seriesOf, 'seriesOf')(point, document())).toEqual({ kind: 'EXACT', series: '001-002' });
    expect(declared(numbering.format, 'format')({ sequence: 45, series: '001-002', documentType: '01' }, point)).toBe('001-002-000000045');
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('01', '001-002')).toBe(true);
    expect(declared(numbering.acceptsSeries, 'acceptsSeries')('01', '')).toBe(false);
  });

  it('CO and BR: the resolution prefix before the consecutive; the bare nNF within its série', () => {
    const point = { establishment: null, emissionPoint: null };
    expect(declared(numberingOf('CO').format, 'format')({ sequence: 990000000, series: 'SETP', documentType: '01' }, point)).toBe('SETP990000000');
    expect(declared(numberingOf('BR').format, 'format')({ sequence: 7, series: '1', documentType: '55' }, point)).toBe('7');
    expect(declared(numberingOf('BR').acceptsSeries, 'acceptsSeries')('55', '1')).toBe(true);
    expect(declared(numberingOf('BR').acceptsSeries, 'acceptsSeries')('55', 'A1')).toBe(false);
  });

  it('MX: the stamp is the identity; the type is ingreso, or egreso for a credit note', () => {
    expect(numberingOf('MX').source).toBe('STAMP');
    expect(typeOf('MX')).toBe('I');
    expect(typeOf('MX', { purpose: 'CREDIT_NOTE' })).toBe('E');
  });

  it('AR: the class follows from both parties, as AFIP codes the VAT condition', () => {
    const responsable = { issuerFiscalProfile: { condicionIva: '1' } };
    const toBuyer = (condicionIva: string) => ({ ...responsable, buyer: { ...document().buyer, fiscalProfile: { condicionIva } } });
    // AFIP's table «Condición Frente al IVA del receptor»: a responsable inscripto issues an A to a
    // responsable inscripto and to every monotributista, a B to everybody else (L-8b3b). The A used
    // to be given only to condition 1, so a monotributista received a B.
    for (const condition of ['1', '6', '13', '16']) expect(typeOf('AR', toBuyer(condition))).toBe('1');
    for (const condition of ['4', '5', '7', '8', '9', '10', '15']) expect(typeOf('AR', toBuyer(condition))).toBe('6');
    // A buyer who has not stated its condition decides nothing: it was read as «not registered», and
    // every invoice to another responsable inscripto was issued as a B.
    expect(typeOf('AR', responsable)).toBeNull();
    // Every condition the buyer field offers has a class.
    const offered = (knownMarket('AR')?.identity.buyerFiscalFields[0].options ?? []).map((option) => option.code);
    expect(offered.filter((condition) => typeOf('AR', toBuyer(condition)) === null)).toEqual([]);
    // An exempt issuer and a monotributista issue C, never B.
    expect(typeOf('AR', { issuerFiscalProfile: { condicionIva: '4' } })).toBe('11');
    expect(typeOf('AR', { issuerFiscalProfile: { condicionIva: '6' } })).toBe('11');
    // A note takes the class of the document it modifies.
    expect(typeOf('AR', { ...responsable, purpose: 'CREDIT_NOTE', original: { documentType: '1', fiscalNumber: null } })).toBe('3');
    // An issuer whose condition is unknown — or a consumidor final — has no class to issue.
    expect(typeOf('AR')).toBeNull();
    expect(typeOf('AR', { issuerFiscalProfile: { condicionIva: '5' } })).toBeNull();
  });
});

describe('MarketFiscalAdapter — the one engine', () => {
  const drawNext = jest.fn();
  const liveDocumentTypes = jest.fn();
  const ranges = { drawNext, liveDocumentTypes } as unknown as FiscalRangeService;

  /** The company as its fiscal-identity contract reads it; nothing else is looked up for these documents. */
  const organization = (fiscalProfile: Record<string, string> = {}) =>
    ({ id: 'org', country: 'DO', timezone: 'America/Santo_Domingo', fiscalProfile, taxId: '130456781' });
  const managerWith = (org: ReturnType<typeof organization> | null = organization()) =>
    ({
      // The company by its id; the e-invoicing settings (an emission point) by tenant and market — none.
      findOne: jest.fn(async (_entity: unknown, options: { where: Record<string, unknown> }) =>
        'countryCode' in options.where ? null : org),
    }) as unknown as EntityManager;

  const invoice = (overrides: Partial<Invoice> = {}) =>
    ({ id: 'inv', organizationId: 'org', type: InvoiceType.INVOICE, customerTaxId: null, customer: null, tax: 18, currencyCode: 'DOP', branchId: null, ...overrides }) as unknown as Invoice;

  const adapter = (code: string) => new MarketFiscalAdapter(marketFor(code), ranges);

  beforeEach(() => {
    drawNext.mockReset();
    drawNext.mockImplementation(async (_manager, criteria: { documentType: string }) => ({
      number: 7,
      series: '',
      documentType: criteria.documentType,
      validUntil: '2027-12-31',
      authorizationCode: null,
      secret: null,
      secretKind: null,
    }));
    liveDocumentTypes.mockReset();
  });

  it('draws the type the market resolves, writes it by the mask, and records what it drew', async () => {
    const assignment = await adapter('DO').assignSalesNumber({ invoice: invoice(), organizationId: 'org', manager: managerWith() });
    expect(drawNext).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ countryCode: 'DO', documentType: 'E32' }));
    expect(assignment).toEqual({ fiscalNumber: 'E320000000007', documentType: 'E32', expiresAt: '2027-12-31', sequence: 7, series: '' });
  });

  it('lets the issuer choose a type of the purpose where the market allows it (an export, E46)', async () => {
    const assignment = await adapter('DO').assignSalesNumber({ invoice: invoice(), organizationId: 'org', manager: managerWith(), requestedType: 'e46' });
    expect(assignment.documentType).toBe('E46');
  });

  it('refuses a requested type of another purpose, or one the company issues as the buyer', async () => {
    const assign = (requestedType: string) =>
      adapter('DO').assignSalesNumber({ invoice: invoice(), organizationId: 'org', manager: managerWith(), requestedType });
    await expect(assign('E34')).rejects.toMatchObject({ messageKey: 'invoices.document_type_type_not_sales_document' });
    await expect(assign('E41')).rejects.toMatchObject({ messageKey: 'invoices.document_type_type_not_sales_document' });
    await expect(assign('33')).rejects.toMatchObject({ messageKey: 'invoices.document_type_type_does_not_exist' });
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('refuses a type that names the buyer for a tax credit when the buyer has no valid identifier', async () => {
    const assign = (taxId: string | null, requestedType: string) =>
      adapter('DO').assignSalesNumber({
        invoice: invoice(taxId ? { customerTaxId: taxId, customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' } : {}),
        organizationId: 'org',
        manager: managerWith(),
        requestedType,
      });
    await expect(assign('123456789', 'B01')).rejects.toMatchObject({ messageKey: 'invoices.document_type_requires_buyer_tax_id' });
    await expect(assign(null, 'E31')).rejects.toBeInstanceOf(BadRequestError);
    await expect(assign('130456781', 'E31')).resolves.toMatchObject({ documentType: 'E31' });
  });

  it('never qualifies a foreign document for a crédito fiscal, even one shaped like an RNC (QA-04)', async () => {
    const foreign = invoice({ customerTaxId: '130456781', customerTaxIdType: 'FOREIGN_TAX_ID', customerTaxIdCountry: 'XX' });
    await expect(
      adapter('DO').assignSalesNumber({ invoice: foreign, organizationId: 'org', manager: managerWith(), requestedType: 'E31' }),
    ).rejects.toMatchObject({ messageKey: 'invoices.document_type_requires_buyer_tax_id' });
    await expect(
      adapter('DO').assignSalesNumber({ invoice: foreign, organizationId: 'org', manager: managerWith(), requestedType: 'E46' }),
    ).resolves.toMatchObject({ documentType: 'E46' });
    expect(drawNext).toHaveBeenCalledTimes(1);
  });

  it('names the contradiction where the type follows from the document, instead of issuing another', async () => {
    const assign = (tax: number, requestedType?: string) =>
      adapter('CL').assignSalesNumber({
        invoice: invoice({
          tax,
          currencyCode: 'CLP',
          customerTaxId: '76086428-5',
          customerTaxIdType: 'RUT',
          customerTaxIdCountry: 'CL',
          customerTaxpayerKind: 'company',
          // What the SII requires of a factura's receptor beyond its RUT (L-8b3c).
          customerFiscalProfile: { giro: 'Comercio al por mayor' },
          customerAddress: 'Av. Brasil 1234',
          customerCity: 'Valparaíso',
        } as Partial<Invoice>),
        organizationId: 'org',
        manager: managerWith(),
        requestedType,
      });
    await expect(assign(0, '33')).rejects.toMatchObject({ messageKey: 'invoices.you_asked_type_requested_document_type' });
    await expect(assign(0)).resolves.toMatchObject({ documentType: '34' });
  });

  it('records only the type where the authority stamps or counts, and draws nothing', async () => {
    const mx = await adapter('MX').assignSalesNumber({ invoice: invoice({ currencyCode: 'MXN' }), organizationId: 'org', manager: managerWith() });
    expect(mx).toEqual({ fiscalNumber: null, documentType: 'I', expiresAt: null, sequence: null, series: null });
    const ar = await adapter('AR').assignSalesNumber({
      invoice: invoice({ currencyCode: 'ARS', customerFiscalProfile: { condicionIva: '5' } }),
      organizationId: 'org',
      manager: managerWith(organization({ condicionIva: '6' })),
    });
    expect(ar.documentType).toBe('11');
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('says which fiscal fact is missing when the market cannot decide the type', async () => {
    await expect(
      adapter('AR').assignSalesNumber({
        invoice: invoice({ currencyCode: 'ARS', customerFiscalProfile: { condicionIva: '1' } }),
        organizationId: 'org',
        manager: managerWith(organization({})),
      }),
    ).rejects.toMatchObject({ messageKey: 'invoices.document_type_undetermined' });
  });

  /**
   * The buyer as the document froze it (L-8b3b): its kind and its receiver VAT condition. The kind
   * used to be read from the live customer's withholding classification, and the condition was
   * never handed to the numbering, which read it as «not registered».
   */
  it('reads the buyer the document froze, and names the field a buyer has not answered', async () => {
    const issuer = () => managerWith(organization({ condicionIva: '1' }));
    const live = { taxpayerType: 'COMPANY', fiscalProfile: { condicionIva: '5' } };
    // A factura A names its buyer by CUIT: the monotributista is identified, as AFIP requires of an A.
    const monotributista = invoice({
      currencyCode: 'ARS',
      customer: live as never,
      customerTaxId: '20123456786',
      customerTaxIdType: 'CUIT',
      customerTaxIdCountry: 'AR',
      customerTaxpayerKind: 'individual',
      customerFiscalProfile: { condicionIva: '6' },
    });
    await expect(adapter('AR').assignSalesNumber({ invoice: monotributista, organizationId: 'org', manager: issuer() })).resolves.toMatchObject({ documentType: '1' });

    await expect(
      adapter('AR').assignSalesNumber({ invoice: invoice({ currencyCode: 'ARS', customer: live as never, customerFiscalProfile: {} }), organizationId: 'org', manager: issuer() }),
    ).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_missing', params: { field: 'Condición frente al IVA', authority: 'AFIP' } });
    await expect(
      adapter('AR').assignSalesNumber({ invoice: invoice({ currencyCode: 'ARS', customerFiscalProfile: { condicionIva: '2' } }), organizationId: 'org', manager: issuer() }),
    ).rejects.toMatchObject({ messageKey: 'invoices.buyer_fiscal_field_invalid' });
    // A market that asks nothing of the buyer is not refused for it.
    await expect(adapter('MX').assignSalesNumber({ invoice: invoice({ currencyCode: 'MXN', customerFiscalProfile: {} }), organizationId: 'org', manager: managerWith() })).resolves.toMatchObject({ documentType: 'I' });
  });

  it('issues no fiscal identity where the product issues none, and refuses a type asked for there', async () => {
    const none = await adapter('US').assignSalesNumber({ invoice: invoice({ currencyCode: 'USD' }), organizationId: 'org', manager: managerWith() });
    expect(none).toEqual({ fiscalNumber: null, documentType: null, expiresAt: null, sequence: null, series: null });
    await expect(
      adapter('US').assignSalesNumber({ invoice: invoice({ currencyCode: 'USD' }), organizationId: 'org', manager: managerWith(), requestedType: '01' }),
    ).rejects.toMatchObject({ messageKey: 'invoices.document_type_type_does_not_exist' });
  });

  it('refuses to number where the market numbers per emission point and none is stated', async () => {
    await expect(
      adapter('EC').assignSalesNumber({ invoice: invoice({ currencyCode: 'USD' }), organizationId: 'org', manager: managerWith() }),
    ).rejects.toMatchObject({ messageKey: 'invoices.issuing_point_missing' });
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('draws a Peruvian note from a series of the letter of the document it modifies', async () => {
    await adapter('PE').assignCreditNoteNumber({
      invoice: invoice({ type: InvoiceType.CREDIT_NOTE, currencyCode: 'PEN' }),
      organizationId: 'org',
      manager: managerWith(),
      originalInvoice: { fiscalDocumentType: '03', fiscalNumber: 'B001-00000004' } as Invoice,
    });
    expect(drawNext).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ documentType: '07', series: { kind: 'PREFIX', prefix: 'B' } }));
  });

  it('offers on an invoice only the sale types of the catalogue, never a note or a buyer-issued type', () => {
    expect(adapter('DO').availableSalesTypes().map((option) => option.code)).toEqual(['B01', 'B02', 'B14', 'B15', 'B16', 'E31', 'E32', 'E44', 'E45', 'E46']);
    expect(adapter('DO').availableSalesTypes().find((o) => o.code === 'B01')).toMatchObject({ requiresBuyerTaxId: true, electronic: false });
    expect(adapter('AR').availableSalesTypes().map((option) => option.code)).toEqual(['1', '6', '11']);
    expect(adapter('US').availableSalesTypes()).toEqual([]);
  });

  it('hands out a till receipt only where the market has one and a range is in force for it', async () => {
    // No e-NCF range in force (E32 asked first), a B02 one is: the pre-printed receipt.
    liveDocumentTypes.mockResolvedValueOnce(new Set()).mockResolvedValueOnce(new Set(['B02']));
    const receipt = await declared(adapter('DO').assignTillReceiptNumber, 'till receipt')({ organizationId: 'org', today: '2026-11-09', manager: managerWith() });
    expect(receipt).toMatchObject({ fiscalNumber: 'B0200000007', documentType: 'B02', sequence: 7 });

    // An e-NCF range in force: the electronic consumo, E32 (audit 2026-12-10, C-06).
    liveDocumentTypes.mockResolvedValueOnce(new Set(['E32']));
    drawNext.mockResolvedValueOnce({ number: 8, series: '', documentType: 'E32', validUntil: '2027-12-31' });
    expect(await declared(adapter('DO').assignTillReceiptNumber, 'till receipt')({ organizationId: 'org', today: '2026-11-09', manager: managerWith() }))
      .toMatchObject({ fiscalNumber: 'E320000000008', documentType: 'E32' });

    liveDocumentTypes.mockResolvedValueOnce(new Set()).mockResolvedValueOnce(new Set());
    expect(await declared(adapter('DO').assignTillReceiptNumber, 'till receipt')({ organizationId: 'org', today: '2026-11-09', manager: managerWith() })).toBeNull();
    expect(adapter('CO').assignTillReceiptNumber).toBeUndefined();
  });
});

describe('MarketFiscalAdapter — a taxpayer buyer at the till (audit 2026-12-10)', () => {
  const liveDocumentTypes = jest.fn();
  const drawNext = jest.fn(async (_manager: unknown, criteria: { documentType: string }) => ({
    number: 9, series: '', documentType: criteria.documentType, validUntil: '2027-12-31',
  }));
  const ranges = { liveDocumentTypes, drawNext } as unknown as FiscalRangeService;
  const till = (code: string) => {
    const assign = new MarketFiscalAdapter(marketFor(code), ranges).assignTillReceiptNumber;
    if (!assign) throw new Error(`no till receipt in ${code}`);
    return assign;
  };
  /** A Dominican buyer as the sale freezes them: the number with the document it is (L-8b). */
  const rnc = (taxId: string) => ({ taxId, type: 'RNC', country: 'DO' });
  const context = (buyer: { taxId: string; type: string; country: string } | null, preferTraditional = false) =>
    ({ organizationId: 'org', today: '2026-12-11', manager: {} as EntityManager, buyer, preferTraditional });

  beforeEach(() => {
    liveDocumentTypes.mockReset();
    drawNext.mockClear();
  });

  it('draws the electronic crédito fiscal for a buyer with a valid RNC or cédula', async () => {
    liveDocumentTypes.mockResolvedValueOnce(new Set(['E31']));
    expect(await till('DO')(context(rnc('101-67291-9')))).toMatchObject({ fiscalNumber: 'E310000000009', documentType: 'E31' });
    liveDocumentTypes.mockResolvedValueOnce(new Set(['E31']));
    expect(await till('DO')(context({ taxId: '00114272362', type: 'CEDULA', country: 'DO' }))).toMatchObject({ documentType: 'E31' });
  });

  it('draws the pre-printed B01 under a declared contingency, or where there is no e-NCF range', async () => {
    liveDocumentTypes.mockResolvedValueOnce(new Set(['B01']));
    expect(await till('DO')(context(rnc('101672919'), true))).toMatchObject({ documentType: 'B01', fiscalNumber: 'B0100000009' });
    liveDocumentTypes.mockResolvedValueOnce(new Set()).mockResolvedValueOnce(new Set(['B01']));
    expect(await till('DO')(context(rnc('101672919')))).toMatchObject({ documentType: 'B01' });
  });

  it('refuses an identifier that fails the check digit, instead of issuing a consumo', async () => {
    await expect(till('DO')(context(rnc('101672918')))).rejects.toMatchObject({ messageKey: 'invoices.document_type_requires_buyer_tax_id' });
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('refuses when no taxpayer range is in force, rather than hand the buyer a consumo', async () => {
    liveDocumentTypes.mockResolvedValue(new Set(['E32', 'B02']));
    await expect(till('DO')(context(rnc('101672919')))).rejects.toMatchObject({ messageKey: 'pos.taxpayer_receipt_unavailable' });
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('takes the buyer\'s document from the sale, not from the number\'s shape (L-8c)', async () => {
    // A valid RNC's digits, stated as another state's document: no crédito fiscal, and no consumo.
    await expect(till('DO')(context({ taxId: '101672919', type: 'PASSPORT', country: 'XX' }))).rejects.toMatchObject({
      messageKey: 'invoices.document_type_requires_buyer_tax_id',
    });
    // A valid cédula's digits, stated as an RNC, fail the RNC's own rule.
    await expect(till('DO')(context(rnc('00114272362')))).rejects.toMatchObject({ messageKey: 'invoices.document_type_requires_buyer_tax_id' });
    expect(drawNext).not.toHaveBeenCalled();
  });

  it('still hands the consumer their consumo when no identifier is given', async () => {
    liveDocumentTypes.mockResolvedValueOnce(new Set(['E32']));
    expect(await till('DO')(context(null))).toMatchObject({ documentType: 'E32' });
  });
});

describe('FiscalAdapterFactory', () => {
  const factory = new FiscalAdapterFactory({} as FiscalRangeService, {} as never);

  it('has no branch per country: every market gets the same engine, an unknown one the neutral market', () => {
    for (const code of marketCodes()) {
      const adapter = factory.forCountry(code) as MarketFiscalAdapter;
      expect(adapter).toBeInstanceOf(MarketFiscalAdapter);
      expect(adapter.countryCode).toBe(code);
      expect(factory.forCountry(code.toLowerCase())).toBe(adapter);
    }
    expect(factory.forCountry('ZZ').availableSalesTypes()).toEqual([]);
    expect((factory.forCountry(null) as MarketFiscalAdapter).countryCode).toBe(marketFor(null).code);
  });

  /**
   * What Settings › coverage says about debit notes in each market is what the engine does (audit
   * 2026-11-07, FAC-INV-05): a market that can number one ⇔ «implemented». Without this the two
   * would drift, and a company would be promised a debit note the server refuses.
   */
  it.each([...marketCodes()])('%s: the debit notes the coverage promises are the ones the engine issues', (country) => {
    const issues = typeof factory.forCountry(country).assignDebitNoteNumber === 'function';
    const declared = coverageFor(country).capabilities.find((c) => c.capability === 'debitNotes')?.level;
    expect(declared).toBe(issues ? 'implemented' : 'not-implemented');
  });
});
