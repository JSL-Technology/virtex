import { BadRequestException } from '@nestjs/common';
import { PosService } from './pos.service';
import { PosRejectionService } from './pos-rejection.service';
import { PosSale, PosSaleStatus } from './entities/pos-sale.entity';
import { PosShiftStatus } from './entities/pos-shift.entity';
import { FiscalSubmissionStatus } from '../einvoicing/entities/fiscal-submission.entity';

/**
 * A till ticket whose e-CF the DGII rejected (audit 2026-12-12, N-02): voided while its shift is
 * open, its unspent number given back; or reissued, under the same number where the DGII did not
 * consume it and a new one otherwise.
 */
const PRODUCT = '33333333-3333-4333-8333-333333333333';
const supervisor = { id: 'sup-1', organizationId: 'org-1', permissions: ['pos:manage_shifts'] } as never;
const noPriceLists = { applicableList: async () => null, breaks: async () => new Map() } as never;
const noPictures = { urlsFor: async () => new Map() } as never;

const rejectedSale = (over: Record<string, unknown> = {}) => ({
  id: 'sale-1',
  organizationId: 'org-1',
  terminalId: 'main',
  shiftId: 's1',
  branchId: null,
  status: PosSaleStatus.PAID,
  subtotal: 100,
  tax: 18,
  total: 118,
  changeDue: 0,
  paymentMethod: 'cash',
  payments: [{ method: 'cash', amount: 118 }],
  items: [{ productId: PRODUCT, productName: 'Widget', price: 50, quantity: 2, taxRate: 0.18, lineSubtotal: 100, lineTax: 18 }],
  fiscalNumber: 'E320000000007',
  fiscalDocumentType: 'E32',
  fiscalSequence: 7,
  fiscalSeries: '',
  customerTaxId: null,
  ...over,
});

const openShift = () => ({ id: 's1', status: PosShiftStatus.OPEN, salesTotal: 118, salesCount: 1, cashSalesTotal: 118, voidedTotal: 0, voidedCount: 0 });

function rejectionsDouble(over: { reusable?: boolean } = {}) {
  return {
    lockRejected: jest.fn(async () => ({ id: 'sub-1', organizationId: 'org-1', countryCode: 'DO', status: FiscalSubmissionStatus.REJECTED, sequenceConsumed: over.reusable === false ? true : false })),
    archive: jest.fn(async () => ({ id: 'rej-1', organizationId: 'org-1' })),
    expiryOfNumber: jest.fn(async () => '2099-12-31'),
    mayReuseNumber: jest.fn(() => over.reusable !== false),
    annul: jest.fn(async () => ({ released: true })),
    reissue: jest.fn(async () => undefined),
    redraw: jest.fn(async () => ({ fiscalNumber: 'E320000000042', documentType: 'E32', sequence: 42, series: '', expiresAt: '2099-12-31' })),
    assertBuyerQualifies: jest.fn(),
  };
}

function voidHarness(options: { submissionStatus: string; returns?: boolean; rejections?: ReturnType<typeof rejectionsDouble> }) {
  const queries = [rejectedSale(), openShift()];
  const manager: any = {
    createQueryBuilder: jest.fn(() => {
      const result = queries.shift();
      const query: any = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), setLock: jest.fn().mockReturnThis(), getOne: jest.fn(async () => result) };
      return query;
    }),
    findOne: jest.fn(async (entity: unknown) => {
      if ((entity as { name?: string })?.name === 'Organization') return { id: 'org-1', country: 'DO', taxId: '131000001', timezone: 'America/Santo_Domingo' };
      if ((entity as { name?: string })?.name === 'Product') return { id: PRODUCT, kind: 'GOOD' };
      return null;
    }),
    query: jest.fn(async (sql: string) => {
      if (sql.includes('FROM "fiscal_submissions"')) return [{ status: options.submissionStatus }];
      if (sql.includes('FROM "pos_sale_returns"')) return options.returns ? [{ '?column?': 1 }] : [];
      return [];
    }),
    save: jest.fn(async (_entity: unknown, value: unknown) => value),
  };
  const inventory: any = { increaseStock: jest.fn().mockResolvedValue(undefined) };
  const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) };
  const posting: any = { reverse: jest.fn().mockResolvedValue(undefined) };
  const submissions: any = { handles: jest.fn(() => true) };
  const rejections = options.rejections ?? rejectionsDouble();
  const service = new PosService({} as never, {} as never, inventory, dataSource, posting, {} as never, noPriceLists, noPictures, submissions, {} as never, {} as never, {} as never, rejections as never);
  return { service, inventory, posting, rejections, manager };
}

describe('PosService.voidSale — an e-CF the DGII rejected', () => {
  it('still refuses to void an e-CF the DGII has not rejected: that is a credit note', async () => {
    const { service, inventory } = voidHarness({ submissionStatus: FiscalSubmissionStatus.ACCEPTED });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toBeInstanceOf(BadRequestException);
    expect(inventory.increaseStock).not.toHaveBeenCalled();
  });

  it('voids a rejected one, archives the rejection and gives its unspent number back', async () => {
    const { service, inventory, posting, rejections } = voidHarness({ submissionStatus: FiscalSubmissionStatus.REJECTED });
    const voided = await service.voidSale('org-1', 'sale-1', { reason: 'montos equivocados' }, supervisor);

    expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED, fiscalRejectedAt: expect.any(Date) });
    expect(inventory.increaseStock).toHaveBeenCalled();
    expect(posting.reverse).toHaveBeenCalled();
    expect(rejections.archive).toHaveBeenCalled();
    expect(rejections.annul).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'sub-1' }),
      expect.objectContaining({ id: 'rej-1' }),
      expect.objectContaining({
        reason: 'montos equivocados',
        release: expect.objectContaining({ fiscalNumber: 'E320000000007', documentType: 'E32', sequence: 7, validUntil: '2099-12-31' }),
      }),
    );
  });

  it('keeps a spent number spent', async () => {
    const rejections = rejectionsDouble({ reusable: false });
    const { service } = voidHarness({ submissionStatus: FiscalSubmissionStatus.REJECTED, rejections });
    await service.voidSale('org-1', 'sale-1', { reason: 'montos equivocados' }, supervisor);
    expect(rejections.annul).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ release: null }));
  });

  it('refuses a rejected sale that already has returns: its credit notes cite it', async () => {
    const { service, rejections } = voidHarness({ submissionStatus: FiscalSubmissionStatus.REJECTED, returns: true });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toMatchObject({ messageKey: 'pos.rejected_sale_has_returns' });
    expect(rejections.annul).not.toHaveBeenCalled();
  });
});

describe('PosRejectionService — reissuing a rejected ticket', () => {
  const harness = (reusable: boolean) => {
    const sale = rejectedSale();
    const manager: any = {
      createQueryBuilder: jest.fn(() => ({ where: jest.fn().mockReturnThis(), setLock: jest.fn().mockReturnThis(), getOne: jest.fn(async () => sale) })),
      findOne: jest.fn(async () => ({ id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' })),
      save: jest.fn(async (_entity: unknown, value: unknown) => value),
      query: jest.fn(async () => []),
    };
    const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), createQueryRunner: jest.fn() };
    const rejections = rejectionsDouble({ reusable });
    const submissions: any = { processPosSale: jest.fn(async () => null) };
    const service = new PosRejectionService(dataSource, rejections as never, submissions);
    // The transmission after commit runs on its own tenant connection; not under test here.
    jest.spyOn(service as never, 'transmit' as never).mockImplementation((() => undefined) as never);
    return { service, rejections, sale };
  };

  it('keeps the e-NCF the DGII did not consume, with the buyer corrected', async () => {
    const { service, rejections } = harness(true);
    const saved = (await service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido', customerTaxId: '1-31-00000-1', customerName: 'Comprador SRL' }, 'sup-1')) as PosSale;
    expect(saved).toMatchObject({ fiscalNumber: 'E320000000007', customerTaxId: '131000001', customerName: 'Comprador SRL' });
    expect(rejections.redraw).not.toHaveBeenCalled();
    expect(rejections.reissue).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ fiscalNumber: 'E320000000007', reason: 'RNC corregido' }));
  });

  it('draws a new e-NCF of the same type when the rejected one is spent', async () => {
    const { service, rejections } = harness(false);
    const saved = (await service.reissueSale('org-1', 'sale-1', { reason: 'rechazo' }, 'sup-1')) as PosSale;
    expect(rejections.redraw).toHaveBeenCalledWith(expect.anything(), 'org-1', 'DO', 'E32', '', expect.any(String));
    expect(saved).toMatchObject({ fiscalNumber: 'E320000000042', fiscalSequence: 42 });
    expect(rejections.reissue).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ fiscalNumber: 'E320000000042' }));
  });
});
