import { Repository } from 'typeorm';
import { PurchaseFiscalRecordsProvider, splitLikeBill } from './purchase-fiscal-records.provider';
import { PurchaseFiscalRecordsRegistry } from '../contracts/fiscal-records/purchase-fiscal-records.registry';
import { VendorBill, VendorBillStatus } from './entities/vendor-bill.entity';
import { VendorDebitNote, VendorDebitNoteStatus } from './entities/vendor-debit-note.entity';
import type { SelfIssuedBillsService } from './self-issued-bills.service';
import type { SelfIssuedStanding } from '../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * What Purchasing tells the purchases return: its bills and the supplier credit notes against them.
 */
describe('PurchaseFiscalRecordsProvider', () => {
  const bill = (overrides: Partial<VendorBill> = {}): VendorBill =>
    ({
      id: 'bill-1',
      organizationId: 'org-1',
      supplierFiscalNumber: 'B0100000001',
      date: '2026-08-10',
      status: VendorBillStatus.OPEN,
      // Who the bill was with, as it froze them when it was recorded (L-8c).
      supplierName: 'Suplidor SRL',
      supplierTaxId: '130862346',
      supplierTaxIdType: 'RNC',
      supplierTaxIdCountry: 'DO',
      supplierCountry: 'DO',
      servicesAmount: 250,
      goodsAmount: 750,
      taxAmount: 180,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      taxToCost: 0,
      taxProportional: 0,
      exciseAmount: 0,
      otherTaxes: 0,
      serviceCharge: 0,
      // What the market's authority asked about the purchase, by the keys that market declares.
      fiscalAttributes: { purchaseCategory: '02' },
      paymentMethodCode: 'TRANSFER',
      total: 1180,
      ...overrides,
    }) as unknown as VendorBill;

  const note = (overrides: Partial<VendorDebitNote> = {}): VendorDebitNote =>
    ({
      id: 'note-1',
      organizationId: 'org-1',
      number: 'ND-2026-000001',
      supplierFiscalNumber: 'B0400000007',
      date: '2026-08-10',
      status: VendorDebitNoteStatus.POSTED,
      amount: 236,
      taxAmount: 36,
      vendorBill: bill(),
      ...overrides,
    }) as unknown as VendorDebitNote;

  /** The company's payment methods, with the authority's code for each where its market has one. */
  const PAYMENT_METHODS = [{ code: 'TRANSFER', fiscal_code: '04' }, { code: 'CASH', fiscal_code: null }];

  /** A query builder that answers `getMany` with the given rows, whatever it was asked. */
  function queryBuilder(rows: VendorBill[]) {
    const builder: Record<string, jest.Mock> = {};
    for (const method of ['leftJoinAndSelect', 'innerJoinAndSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy']) {
      builder[method] = jest.fn().mockReturnValue(builder);
    }
    builder['getMany'] = jest.fn().mockResolvedValue(rows);
    return builder;
  }

  function provider(
    bills: VendorBill[],
    notes: VendorDebitNote[],
    paidLater: VendorBill[] = [],
    standings: ReadonlyMap<string, Pick<SelfIssuedStanding, 'status'>> = new Map(),
  ) {
    const registry = new PurchaseFiscalRecordsRegistry();
    const instance = new PurchaseFiscalRecordsProvider(
      {
        find: jest.fn().mockResolvedValue(bills),
        createQueryBuilder: jest.fn(() => queryBuilder(paidLater)),
        manager: { query: jest.fn().mockResolvedValue(PAYMENT_METHODS) },
      } as unknown as Repository<VendorBill>,
      { find: jest.fn().mockResolvedValue(notes) } as unknown as Repository<VendorDebitNote>,
      registry,
      { standings: jest.fn().mockResolvedValue(standings) } as unknown as SelfIssuedBillsService,
    );
    instance.onModuleInit();
    return { instance, registry };
  }

  it('sends again a bill of an earlier month paid in this one with a withholding, on its own date', async () => {
    const earlier = bill({ id: 'bill-0', supplierFiscalNumber: 'B0100000000', date: '2026-07-28', paidAt: '2026-08-05', taxWithheld: 54 } as Partial<VendorBill>);
    const { instance } = provider([bill()], [], [earlier]);
    const records = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });
    expect(records.map((record) => [record.fiscalNumber, record.date, record.paidOn, record.taxWithheld])).toEqual([
      ['B0100000000', '2026-07-28', '2026-08-05', 54],
      ['B0100000001', '2026-08-10', null, 0],
    ]);
  });

  it('tells the return which regimes withheld on the bill, and none on a credit note against it', async () => {
    const withheld = bill({ withholdingRegimeCodes: ['DO-ITBIS-100-RST'], taxWithheld: 180 });
    const { instance } = provider([withheld, bill({ id: 'bill-2', date: '2026-08-20', withholdingRegimeCodes: null } as unknown as Partial<VendorBill>)], [note({ vendorBill: withheld })]);
    const records = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });
    expect(records.map((record) => [record.kind, record.withholdingRegimeCodes])).toEqual([
      ['bill', ['DO-ITBIS-100-RST']],
      ['credit_note', []],
      ['bill', []],
    ]);
  });

  it('registers itself as the source of purchase records', () => {
    const { instance, registry } = provider([], []);
    expect(registry.source()).toBe(instance);
  });

  it('names the supplier as the bill froze them, whatever their record says now', async () => {
    // The record renamed and given another number after the month was filed: the 606 sent again
    // names the supplier the bill was recorded with.
    const renamed = bill({ vendor: { name: 'Otro Nombre SRL', taxId: '101000000', country: 'US' } as never });
    const { instance } = provider([renamed], []);
    const [record] = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });
    expect(record).toMatchObject({
      supplierName: 'Suplidor SRL',
      supplierTaxId: '130862346',
      supplierTaxIdType: 'RNC',
      supplierTaxIdCountry: 'DO',
      supplierCountry: 'DO',
    });
  });

  it('reports a credit note with its bill as the comprobante it modifies, split like the bill', async () => {
    const { instance } = provider([bill()], [note()]);
    const [billRecord, noteRecord] = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });

    // The authority's code for how it was paid comes from the method that settled it, not from a
    // code stored on every purchase of every market.
    expect(billRecord).toMatchObject({ kind: 'bill', fiscalNumber: 'B0100000001', paymentFiscalCode: '04' });
    expect(noteRecord).toMatchObject({
      kind: 'credit_note',
      reference: 'ND-2026-000001',
      fiscalNumber: 'B0400000007',
      modifiedFiscalNumber: 'B0100000001',
      supplierTaxId: '130862346',
      supplierTaxIdType: 'RNC',
      supplierTaxIdCountry: 'DO',
      fiscalAttributes: { purchaseCategory: '02' },
      // Not what the note says: a return that codes a note on that column codes it itself.
      paymentFiscalCode: null,
      // 200 before tax, 25 / 75 the way the bill was split.
      servicesAmount: 50,
      goodsAmount: 150,
      taxAmount: 36,
      total: 236,
    });
  });

  it('keeps one chronology: a note after the bills of its day, before the later bills', async () => {
    const { instance } = provider(
      [bill(), bill({ id: 'bill-2', supplierFiscalNumber: 'B0100000002', date: '2026-08-20' })],
      [note({ date: '2026-08-10' })],
    );
    const documents = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });
    expect(documents.map((document) => document.fiscalNumber)).toEqual(['B0100000001', 'B0400000007', 'B0100000002']);
  });

  it('puts the whole amount under goods when the bill recorded no split, without losing a cent', () => {
    expect(splitLikeBill({ amount: 100.01, taxAmount: 0 }, { servicesAmount: 0, goodsAmount: 0 })).toEqual({
      services: 0,
      goods: 100.01,
    });
    // A third each way: the goods take the rounding remainder.
    expect(splitLikeBill({ amount: 100, taxAmount: 0 }, { servicesAmount: 1, goodsAmount: 2 })).toEqual({
      services: 33.33,
      goods: 66.67,
    });
  });

  it('publishes no payment code where the market’s authority has no catalogue for it', async () => {
    const { instance } = provider([bill({ paymentMethodCode: 'CASH' }), bill({ id: 'b-3', paymentMethodCode: null })], []);
    const documents = await instance.fiscalDocuments({ organizationId: 'org-1', from: '2026-08-01', to: '2026-08-31' });
    expect(documents.map((document) => document.paymentFiscalCode)).toEqual([null, null]);
  });

  it('refuses a second, different source rather than answering a return twice', () => {
    const { registry } = provider([], []);
    expect(() => registry.register({ sourceName: 'other' } as never)).toThrow(/already answered/);
  });

  it('says plainly when nothing answers for purchases', () => {
    expect(() => new PurchaseFiscalRecordsRegistry().source()).toThrow();
  });
});
