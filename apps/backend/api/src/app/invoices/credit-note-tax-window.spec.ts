import { FiscalSubmission } from '../einvoicing/entities/fiscal-submission.entity';
import { Invoice, InvoiceStatus, InvoiceType } from './entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from './entities/invoice-line-item.entity';
import { invoicesServiceWith } from './testing/invoices-service';
import { unitOfWorkOver } from '../shared/tenancy/testing';
import { atInstant } from '../common/testing/clock';

/**
 * A Dominican credit note issued more than thirty days after the invoice gives back the price
 * only: the ITBIS the invoice bore stays declared (Reglamento 293-11 arts. 8 and 28; Código
 * Tributario art. 338; DGII Consultas 18-2024 and 5-2025). Within thirty days, and in a market
 * that does not close the window, the note carries the tax. Audit 2026-12-10.
 *
 * The service is built by its constructor; the arithmetic, the window and the issue are the real ones.
 */
describe('credit note: the tax-refund window of the market', () => {
  // The company's settings, read by entity name: no private import of another module's entity.
  const isSettings = (entity: unknown) => (entity as { name?: string })?.name === 'OrganizationSettings';

  const invoiceOn = (issueDate: string, country: string, rate = 0.18) => {
    const line = Object.assign(new InvoiceLineItem(), {
      id: 'line-1',
      productId: 'p-1',
      description: 'Silla',
      quantity: 2,
      creditedQuantity: 0,
      price: 1000,
      discountRate: 0,
      taxTreatment: TaxTreatment.TAXED,
      taxRate: rate,
      taxableBase: 2000,
      lineSubtotal: 2000,
      exciseAmount: 0,
      isService: false,
      unitCost: 600,
      unitOfMeasure: 'UND',
    });
    const original = Object.assign(new Invoice(), {
      id: 'inv-1',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      status: InvoiceStatus.PENDING,
      invoiceNumber: 'FAC-1',
      issueDate,
      currencyCode: 'DOP',
      exchangeRate: 1,
      lineItems: [line],
      subtotal: 2000,
      discountTotal: 0,
      serviceCharge: 0,
      tax: 2000 * rate,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      total: 2000 * (1 + rate),
      creditedTotal: 0,
      balance: 2000 * (1 + rate),
      branchId: null,
      customerId: 'c-1',
      customerName: 'Cliente',
      // What it declared to the authority when issued (DO: TipoIngresos 01, operations); its notes declare the same.
      fiscalAttributes: country === 'DO' ? { tipoIngreso: '01' } : {},
    });
    return { original, country };
  };

  /**
   * The service as the application builds it, over a company in `country`, on `today` in its
   * calendar. What it reads of the database answers from these rows; issuing runs for real, up to
   * the regime's number and the posting, which answer here.
   */
  const serviceFor = ({ original, country }: ReturnType<typeof invoiceOn>, today: string) => {
    const taken: string[] = [];
    const company = { id: 'org-1', country, taxId: '131246753', timezone: 'America/Santo_Domingo' };
    const manager = {
      getRepository: (entity: { name?: string }) =>
        entity === Invoice
          ? {
              createQueryBuilder: () => {
                const query = { where: () => query, andWhere: () => query, setLock: () => query, getOne: async () => original };
                return query;
              },
              findOne: async () => original,
            }
          : { findOne: async () => company },
      // No electronic submission behind the invoice; the company and its books' currency.
      findOne: async (entity: unknown) =>
        entity === FiscalSubmission ? null : isSettings(entity) ? { organizationId: 'org-1', baseCurrency: 'DOP' } : company,
      // No program of the company listens for its events (`publishInvoiceEvent`).
      query: async () => [],
      create: (_entity: unknown, values: object) => ({ ...values }),
      // As TypeORM saves: the same object, with the id the database gave a new row.
      save: async <T extends { id?: string }>(value: T) => Object.assign(value, { id: value.id ?? 'note-1' }),
    };
    // What the regime numbers a note with: the authority's series for a modification.
    const regime = {
      assignCreditNoteNumber: async () => {
        taken.push('number');
        return { fiscalNumber: 'E340000000001', documentType: 'E34', expiresAt: '2027-12-31', sequence: 1, series: '' };
      },
    };
    const service = invoicesServiceWith({
      db: unitOfWorkOver(manager),
      // The rates in force on the original's date: the ones its lines carry (SP-03).
      taxCalculation: { ratesOn: async () => ({ tenantTaxRates: [], statutoryTaxRates: null, taxDate: original.issueDate }) },
      numberSeries: { allocate: async () => 'NC-1' },
      invoicingSettings: { load: async () => ({ fiscalEmissionMode: 'ELECTRONIC' }) },
      fiscalAdapterFactory: {
        getAdapter: async () => regime,
        // The sales types are the invoice's business, not the note's: none is offered here.
        forCountry: () => ({ availableSalesTypes: () => [], liveTypes: async () => new Set<string>(), automaticTypes: () => [] }),
      },
      contingencies: {
        paperIssuing: async () => ({ declarationRequired: false, covered: false }),
        assertPaperAllowed: async () => undefined,
      },
      signing: { isReadyToSign: async () => true, assertReadyToSign: async () => undefined },
      // Transmission is not what this suite is about: no regime pipeline takes the note.
      fiscalSubmissions: { handles: () => false },
      posting: { post: async () => undefined },
      goods: {
        hold: async (_manager: unknown, _organizationId: string, products: string[]) => void taken.push(`goods ${products.join()}`),
        increaseStock: jest.fn(async () => ({ unitCost: 600 })),
      },
      eventEmitter: { emit: jest.fn() },
    });
    // «Today» is the company's: noon in Santo Domingo, whatever the machine's zone.
    const createCreditNote = (dto: Parameters<typeof service.createCreditNote>[0]) =>
      atInstant(`${today}T16:00:00Z`, () => service.createCreditNote(dto, 'org-1'));
    return { service: { createCreditNote }, original, taken };
  };

  it('within thirty days the note credits the ITBIS, and a full credit annuls the invoice', async () => {
    const { service, original } = serviceFor(invoiceOn('2026-11-10', 'DO'), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' });
    expect(note).toMatchObject({ subtotal: 2000, tax: 360, total: 2360, adjustmentReason: 'ANNULMENT' });
    expect(original.status).toBe(InvoiceStatus.VOID);
  });

  it('past thirty days only the price goes back: no ITBIS on the note, and the invoice is not annulled', async () => {
    const { service, original } = serviceFor(invoiceOn('2026-11-09', 'DO'), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' });
    expect(note).toMatchObject({ subtotal: 2000, tax: 0, total: 2000, adjustmentReason: 'GOODS_RETURN' });
    expect(note.lineItems?.[0]).toMatchObject({ taxAmount: 0, taxTreatment: TaxTreatment.EXEMPT });
    expect(original.status).not.toBe(InvoiceStatus.VOID);
    // The ITBIS the customer was charged is still owed on the invoice: the note did not credit it.
    expect(original.balance).toBe(360);
    expect(original.creditedTotal).toBe(2000);
  });

  it('takes its goods before its number, and none when they do not come back (R-15)', async () => {
    const returned = serviceFor(invoiceOn('2026-11-20', 'DO'), '2026-12-10');
    await returned.service.createCreditNote({ invoiceId: 'inv-1' });
    expect(returned.taken).toEqual([`goods ${returned.original.lineItems?.[0].productId}`, 'number']);

    const priced = serviceFor(invoiceOn('2026-11-20', 'DO'), '2026-12-10');
    await priced.service.createCreditNote({ invoiceId: 'inv-1', restockGoods: false });
    expect(priced.taken).toEqual(['number']);
  });

  it('a market that does not close the window credits the tax however late', async () => {
    const { service } = serviceFor(invoiceOn('2024-01-10', 'MX', 0.16), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' });
    expect(note).toMatchObject({ subtotal: 2000, tax: 320, total: 2320 });
  });

  it('credits each excise by its code, keeping it inside the ITBIS base (N-03)', async () => {
    const fixture = invoiceOn('2026-11-20', 'DO');
    const [line] = fixture.original.lineItems ?? [];
    Object.assign(line, {
      exciseAmount: 200,
      taxAmount: 396,
      exciseDetails: {
        excises: [{ code: '023', printedRate: 10, amount: 200, inConsumptionTaxBase: true }],
        attributes: { CantidadReferencia: 1, PrecioUnitarioReferencia: 1500 },
      },
    });
    Object.assign(fixture.original, { tax: 396, excise: 200, total: 2596, balance: 2596 });
    const { service } = serviceFor(fixture, '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' });
    expect(note).toMatchObject({ subtotal: 2000, excise: 200, tax: 396, total: 2596 });
    expect(note.lineItems?.[0].exciseDetails).toEqual({
      excises: [{ code: '023', printedRate: 10, amount: 200, inConsumptionTaxBase: true }],
      attributes: { CantidadReferencia: 1, PrecioUnitarioReferencia: 1500 },
    });
  });
});
