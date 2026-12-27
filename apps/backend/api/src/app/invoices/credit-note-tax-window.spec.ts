import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { InvoiceStatus, InvoiceType, TaxTreatment } from '@virtex/shared/types';
import { FiscalSubmission } from '../einvoicing/entities/fiscal-submission.entity';
import { Invoice } from './entities/invoice.entity';
import { InvoiceLineItem } from './entities/invoice-line-item.entity';
import { InvoicesService } from './invoices.service';

/**
 * A Dominican credit note issued more than thirty days after the invoice gives back the price
 * only: the ITBIS the invoice bore stays declared (Reglamento 293-11 arts. 8 and 28; Código
 * Tributario art. 338; DGII Consultas 18-2024 and 5-2025). Within thirty days, and in a market
 * that does not close the window, the note carries the tax. Audit 2026-12-10.
 *
 * The service is built with only what `createCreditNote` reads; the arithmetic is the real one.
 */
describe('credit note: the tax-refund window of the market', () => {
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
      netReceivable: 2000 * (1 + rate),
      balance: 2000 * (1 + rate),
      branchId: null,
      customerId: 'c-1',
      customerName: 'Cliente',
    });
    return { original, country };
  };

  const serviceFor = ({ original, country }: ReturnType<typeof invoiceOn>, today: string) => {
    const saved: unknown[] = [];
    const taken: string[] = [];
    const announced: Array<{ name: string; inside: boolean; payload: unknown }> = [];
    let inside = false;
    let credited = 0;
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
          : { findOne: async () => ({ id: 'org-1', country }) },
      // The books' currency (`organizationBaseCurrency`); no electronic submission behind the invoice.
      findOne: async (entity: unknown) => (entity === FiscalSubmission ? null : { organizationId: 'org-1', baseCurrency: 'DOP' }),
      // What settles the invoice (`restateInvoiceBalance`): nothing collected, and the notes issued
      // here. No program of the company listens for its events (`publishIntegrationEvent`).
      query: async (sql: string) => (sql.includes('customer_payment_lines') ? [{ collected: '0', credited: String(credited) }] : []),
      create: (_entity: unknown, values: object) => ({ ...values }),
      save: async (value: unknown) => {
        saved.push(value);
        return value;
      },
    };
    const service = Object.create(InvoicesService.prototype) as InvoicesService;
    Object.assign(service, {
      dataSource: {
        transaction: async (work: (m: unknown) => Promise<unknown>) => {
          inside = true;
          return work(manager).finally(() => (inside = false));
        },
      },
      taxRatesOn: async () => ({}),
      documentSequencesService: { getNextNumber: async () => 'NC-1' },
      fiscalToday: async () => today,
      issueWithin: async (note: Invoice) => {
        taken.push('number');
        credited += Number(note.netReceivable);
        return { ...note, id: 'note-1', fiscalNumber: 'E340000000001' };
      },
      goods: {
        hold: async (_manager: unknown, _organizationId: string, products: string[]) => void taken.push(`goods ${products.join()}`),
        increaseStock: jest.fn(async () => ({ unitCost: 600, lots: [] })),
      },
      eventEmitter: { emit: (name: string, payload: unknown) => announced.push({ name, inside, payload }) },
      triggerFiscalTransmission: jest.fn(),
    });
    return { service, original, taken, announced };
  };

  it('within thirty days the note credits the ITBIS, and a full credit annuls the invoice', async () => {
    const { service, original } = serviceFor(invoiceOn('2026-11-10', 'DO'), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' }, 'org-1');
    expect(note).toMatchObject({ subtotal: 2000, tax: 360, total: 2360, adjustmentReason: 'ANNULMENT' });
    expect(original.status).toBe(InvoiceStatus.VOID);
  });

  it('past thirty days only the price goes back: no ITBIS on the note, and the invoice is not annulled', async () => {
    const { service, original } = serviceFor(invoiceOn('2026-11-09', 'DO'), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' }, 'org-1');
    expect(note).toMatchObject({ subtotal: 2000, tax: 0, total: 2000, adjustmentReason: 'GOODS_RETURN' });
    expect(note.lineItems?.[0]).toMatchObject({ taxAmount: 0, taxTreatment: TaxTreatment.EXEMPT });
    expect(original.status).not.toBe(InvoiceStatus.VOID);
    // The ITBIS the customer was charged is still owed on the invoice: the note did not credit it.
    expect(original.balance).toBe(360);
    expect(original.creditedTotal).toBe(2000);
  });

  it('takes its goods before its number, and none when they do not come back (R-15)', async () => {
    const returned = serviceFor(invoiceOn('2026-11-20', 'DO'), '2026-12-10');
    await returned.service.createCreditNote({ invoiceId: 'inv-1' }, 'org-1');
    expect(returned.taken).toEqual([`goods ${returned.original.lineItems?.[0].productId}`, 'number']);

    const priced = serviceFor(invoiceOn('2026-11-20', 'DO'), '2026-12-10');
    await priced.service.createCreditNote({ invoiceId: 'inv-1', restockGoods: false }, 'org-1');
    expect(priced.taken).toEqual(['number']);
  });

  /**
   * The note was announced without saying whose company it was, so no process started by a credit note ever
   * ran, and from inside its transaction, before it existed for anybody else (FU-05).
   */
  it('is announced complete once it is in the database, and so is the invoice it voids', async () => {
    const { service, announced } = serviceFor(invoiceOn('2026-11-10', 'DO'), '2026-12-10');
    await service.createCreditNote({ invoiceId: 'inv-1', reason: 'Devolución' } as never, 'org-1');
    const about = { organizationId: 'org-1', invoiceId: 'inv-1', invoiceNumber: 'FAC-1', customerId: 'c-1', customerName: 'Cliente', currencyCode: 'DOP' };
    expect(announced).toEqual([
      { name: BUSINESS_EVENTS.CREDIT_NOTE_CREATED.name, inside: false, payload: { ...about, noteId: 'note-1', noteNumber: 'NC-1', total: 2360, actorUserId: null } },
      { name: BUSINESS_EVENTS.INVOICE_VOIDED.name, inside: false, payload: expect.objectContaining({ ...about, status: InvoiceStatus.VOID, balance: 0, reason: expect.any(String) }) },
    ]);
  });

  it('a market that does not close the window credits the tax however late', async () => {
    const { service } = serviceFor(invoiceOn('2024-01-10', 'MX', 0.16), '2026-12-10');
    const note = await service.createCreditNote({ invoiceId: 'inv-1' }, 'org-1');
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
    const note = await service.createCreditNote({ invoiceId: 'inv-1' }, 'org-1');
    expect(note).toMatchObject({ subtotal: 2000, excise: 200, tax: 396, total: 2596 });
    expect(note.lineItems?.[0].exciseDetails).toEqual({
      excises: [{ code: '023', printedRate: 10, amount: 200, inConsumptionTaxBase: true }],
      attributes: { CantidadReferencia: 1, PrecioUnitarioReferencia: 1500 },
    });
  });
});
