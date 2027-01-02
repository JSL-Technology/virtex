import { BadRequestException } from '@nestjs/common';
import { PosService } from './pos.service';
import { PosRejectionService } from './pos-rejection.service';
import { PosSale, PosSaleStatus } from './entities/pos-sale.entity';
import { PosShiftStatus } from './entities/pos-shift.entity';
import { FiscalSubmission, FiscalSubmissionStatus } from '../einvoicing/entities/fiscal-submission.entity';
import { UnreceivedCause } from '../einvoicing/services/fiscal-rejection.service';
import { taxCalculationFor } from '../taxes/contracts/tax-calculation.testing';
import { partyDocumentsAsDeclared } from '../localization/contracts/party-document-resolver.testing';

/**
 * A till ticket whose e-CF the DGII rejected (audit 2026-12-12, N-02), or that its rules refused
 * before it was ever sent (QA-05): voided while its shift is open, its unspent number given back;
 * or reissued, under the same number where the DGII did not consume it and a new one otherwise.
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
  // A ticket from before the expiry was stamped on it (QA-06).
  fiscalNumberExpiresAt: null as string | null,
  ...over,
});

const openShift = () => ({ id: 's1', status: PosShiftStatus.OPEN, salesTotal: 118, salesCount: 1, cashSalesTotal: 118, voidedTotal: 0, voidedCount: 0 });

/** The same ticket issued on paper during a contingency, and the e-CF that replaces it (Decreto 587-24, art. 41). */
const paper = { fiscalNumber: 'B0200000007', fiscalDocumentType: 'B02', fiscalSequence: 7 };
const replacing = { replacesFiscalNumber: 'B0200000007', fiscalNumber: 'E320000000009', documentType: 'E32', sequenceExpiresOn: '2099-12-31' };

function rejectionsDouble(over: { reusable?: boolean; cause?: UnreceivedCause | null; submission?: Record<string, unknown> } = {}) {
  const cause = over.cause === undefined ? UnreceivedCause.REJECTED : over.cause;
  const submission = {
    id: 'sub-1', organizationId: 'org-1', countryCode: 'DO',
    status: cause === UnreceivedCause.NEVER_DELIVERED ? FiscalSubmissionStatus.ERROR : FiscalSubmissionStatus.REJECTED,
    sequenceConsumed: cause === UnreceivedCause.NEVER_DELIVERED ? null : over.reusable === false ? true : false,
    ...over.submission,
  };
  return {
    causeOf: jest.fn(async () => cause),
    lockUnreceived: jest.fn(async () => ({ submission, cause })),
    archive: jest.fn(async () => ({ id: 'rej-1', organizationId: 'org-1' })),
    expiryOfNumber: jest.fn(async () => '2099-12-31'),
    mayReuseNumber: jest.fn(() => over.reusable !== false),
    annul: jest.fn(async () => ({ released: true })),
    annulReplacement: jest.fn(async () => ({ released: true })),
    reissueReplacement: jest.fn(async () => undefined),
    reissue: jest.fn(async () => undefined),
    redraw: jest.fn(async () => ({ fiscalNumber: 'E320000000042', documentType: 'E32', sequence: 42, series: '', expiresAt: '2099-12-31' })),
    assertBuyerQualifies: jest.fn(),
  };
}

function voidHarness(options: {
  cause: UnreceivedCause | null;
  returns?: boolean;
  rejections?: ReturnType<typeof rejectionsDouble>;
  sale?: Record<string, unknown>;
  /** The submission of the sale, over an ordinary one; null where it has none. */
  submission?: Record<string, unknown> | null;
}) {
  const queries = [rejectedSale(options.sale), openShift()];
  const manager: any = {
    createQueryBuilder: jest.fn(() => {
      const result = queries.shift();
      const query: any = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), setLock: jest.fn().mockReturnThis(), getOne: jest.fn(async () => result) };
      return query;
    }),
    findOne: jest.fn(async (entity: unknown) => {
      if ((entity as { name?: string })?.name === 'Organization') return { id: 'org-1', country: 'DO', taxId: '131000001', timezone: 'America/Santo_Domingo' };
      if ((entity as { name?: string })?.name === 'Product') return { id: PRODUCT, kind: 'GOOD' };
      if (entity === FiscalSubmission) {
        return options.submission === null ? null : { id: 'sub-1', organizationId: 'org-1', posSaleId: 'sale-1', ...options.submission };
      }
      return null;
    }),
    query: jest.fn(async (sql: string) => {
      if (sql.includes('FROM "pos_sale_returns"')) return options.returns ? [{ '?column?': 1 }] : [];
      return [];
    }),
    save: jest.fn(async (_entity: unknown, value: unknown) => value),
  };
  const inventory: any = { hold: jest.fn().mockResolvedValue(undefined), increaseStock: jest.fn().mockResolvedValue(undefined) };
  const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) };
  const posting: any = { reverse: jest.fn().mockResolvedValue(undefined) };
  const submissions: any = { handles: jest.fn(() => true) };
  const rejections = options.rejections ?? rejectionsDouble({ cause: options.cause, submission: options.submission ?? {} });
  const service = new PosService({} as never, {} as never, inventory, dataSource, posting, {} as never, noPriceLists, noPictures, taxCalculationFor(), submissions, {} as never, {} as never, {} as never, {} as never, partyDocumentsAsDeclared(), rejections as never);
  return { service, inventory, posting, rejections, manager };
}

describe('PosService.voidSale — an e-CF the DGII rejected, or never received', () => {
  it('still refuses to void an e-CF the DGII holds or may hold: that is a credit note', async () => {
    const { service, inventory, rejections } = voidHarness({ cause: null });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toBeInstanceOf(BadRequestException);
    expect(inventory.increaseStock).not.toHaveBeenCalled();
    expect(rejections.lockUnreceived).not.toHaveBeenCalled();
  });

  it('voids a rejected one, archives the rejection and gives its unspent number back', async () => {
    const { service, inventory, posting, rejections } = voidHarness({ cause: UnreceivedCause.REJECTED });
    const voided = await service.voidSale('org-1', 'sale-1', { reason: 'montos equivocados' }, supervisor);

    expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED, fiscallyVoidAt: expect.any(Date) });
    expect(inventory.increaseStock).toHaveBeenCalled();
    expect(posting.reverse).toHaveBeenCalled();
    expect(rejections.archive).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'sub-1' }), UnreceivedCause.REJECTED);
    expect(rejections.annul).toHaveBeenCalledWith(
      expect.anything(),
      { submission: expect.objectContaining({ id: 'sub-1' }), cause: UnreceivedCause.REJECTED },
      expect.objectContaining({ id: 'rej-1' }),
      expect.objectContaining({
        reason: 'montos equivocados',
        release: expect.objectContaining({ fiscalNumber: 'E320000000007', documentType: 'E32', sequence: 7, validUntil: '2099-12-31' }),
      }),
    );
  });

  it('voids one the rules refused before it was sent, withdrawing it and giving its number back (QA-05)', async () => {
    const { service, inventory, rejections } = voidHarness({ cause: UnreceivedCause.NEVER_DELIVERED });
    const voided = await service.voidSale('org-1', 'sale-1', { reason: 'ITBIS mal aplicado' }, supervisor);

    expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED, fiscallyVoidAt: expect.any(Date) });
    expect(inventory.increaseStock).toHaveBeenCalled();
    expect(rejections.archive).toHaveBeenCalledWith(expect.anything(), expect.anything(), UnreceivedCause.NEVER_DELIVERED);
    expect(rejections.mayReuseNumber).toHaveBeenCalledWith(expect.objectContaining({ sequenceConsumed: null }), UnreceivedCause.NEVER_DELIVERED, '2099-12-31', expect.any(String));
    expect(rejections.annul).toHaveBeenCalledWith(
      expect.anything(),
      { submission: expect.objectContaining({ id: 'sub-1' }), cause: UnreceivedCause.NEVER_DELIVERED },
      expect.anything(),
      expect.objectContaining({ release: expect.objectContaining({ fiscalNumber: 'E320000000007', sequence: 7 }) }),
    );
  });

  it('keeps a spent number spent', async () => {
    const rejections = rejectionsDouble({ reusable: false });
    const { service } = voidHarness({ cause: UnreceivedCause.REJECTED, rejections });
    await service.voidSale('org-1', 'sale-1', { reason: 'montos equivocados' }, supervisor);
    expect(rejections.annul).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ release: null }));
  });

  it('refuses a rejected sale that already has returns: its credit notes cite it', async () => {
    const { service, rejections } = voidHarness({ cause: UnreceivedCause.REJECTED, returns: true });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toMatchObject({ messageKey: 'pos.rejected_sale_has_returns' });
    expect(rejections.annul).not.toHaveBeenCalled();
  });

  it('refuses any sale that already has a return: its goods and its money came back once (R-03)', async () => {
    const { service, inventory, posting } = voidHarness({ cause: null, returns: true, sale: paper, submission: null });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toMatchObject({
      messageKey: 'pos.sale_has_returns',
      params: { fiscalNumber: 'B0200000007' },
    });
    expect(inventory.increaseStock).not.toHaveBeenCalled();
    expect(posting.reverse).not.toHaveBeenCalled();
  });

  describe('a ticket issued on paper during a contingency (R-03)', () => {
    it('is voided like any paper ticket while no e-CF replaces it', async () => {
      const { service, rejections } = voidHarness({ cause: null, sale: paper, submission: null });
      const voided = await service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor);
      expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED });
      expect(voided.fiscallyVoidAt).toBeUndefined();
      expect(rejections.annulReplacement).not.toHaveBeenCalled();
    });

    it('is not voided once the authority holds, or may hold, the e-CF that replaces it', async () => {
      const { service, inventory } = voidHarness({ cause: null, sale: paper, submission: replacing });
      await expect(service.voidSale('org-1', 'sale-1', { reason: 'error' }, supervisor)).rejects.toMatchObject({
        messageKey: 'pos.electronic_sale_needs_credit_note',
        // The number the authority has the sale under.
        params: { fiscalNumber: 'E320000000009' },
      });
      expect(inventory.increaseStock).not.toHaveBeenCalled();
    });

    it('is voided with its replacement, where the authority rejected that one', async () => {
      const { service, rejections } = voidHarness({ cause: UnreceivedCause.REJECTED, sale: paper, submission: replacing });
      const voided = await service.voidSale('org-1', 'sale-1', { reason: 'venta duplicada' }, supervisor);
      // Voided on paper, and so in the 608: not as a document that never existed fiscally.
      expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED, fiscalNumber: 'B0200000007' });
      expect(voided.fiscallyVoidAt).toBeUndefined();
      expect(rejections.annulReplacement).toHaveBeenCalledWith(
        expect.anything(),
        'org-1',
        expect.objectContaining({ submission: expect.objectContaining(replacing) }),
        expect.objectContaining({ actorUserId: 'sup-1', reason: 'venta duplicada' }),
      );
      // The paper number is not the replacement's, and goes back to no electronic range.
      expect(rejections.annul).not.toHaveBeenCalled();
    });
  });
});

describe('PosRejectionService — reissuing a rejected ticket', () => {
  const harness = (reusable: boolean, over: { sale?: Record<string, unknown>; submission?: Record<string, unknown> } = {}) => {
    const sale = rejectedSale(over.sale);
    const manager: any = {
      createQueryBuilder: jest.fn(() => ({ where: jest.fn().mockReturnThis(), setLock: jest.fn().mockReturnThis(), getOne: jest.fn(async () => sale) })),
      findOne: jest.fn(async () => ({ id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' })),
      save: jest.fn(async (_entity: unknown, value: unknown) => value),
      query: jest.fn(async () => []),
    };
    const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), createQueryRunner: jest.fn() };
    const rejections = rejectionsDouble({ reusable, submission: over.submission });
    const submissions: any = { processPosSale: jest.fn(async () => null), assertPosSaleIssuable: jest.fn(async () => undefined) };
    const service = new PosRejectionService(dataSource, rejections as never, submissions, partyDocumentsAsDeclared());
    // The transmission after commit runs on its own tenant connection; not under test here.
    jest.spyOn(service as never, 'transmit' as never).mockImplementation((() => undefined) as never);
    return { service, rejections, sale, submissions };
  };

  it('keeps the e-NCF the DGII did not consume, with the buyer corrected', async () => {
    const { service, rejections } = harness(true);
    const saved = (await service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido', customerTaxId: '131-24679-6', customerName: 'Comprador SRL' }, 'sup-1')) as PosSale;
    expect(saved).toMatchObject({ fiscalNumber: 'E320000000007', customerTaxId: '131246796', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO', customerName: 'Comprador SRL' });
    expect(rejections.redraw).not.toHaveBeenCalled();
    expect(rejections.reissue).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ fiscalNumber: 'E320000000007', reason: 'RNC corregido' }));
  });

  it('draws a new e-NCF of the same type when the rejected one is spent', async () => {
    const { service, rejections } = harness(false);
    const saved = (await service.reissueSale('org-1', 'sale-1', { reason: 'rechazo' }, 'sup-1')) as PosSale;
    expect(rejections.redraw).toHaveBeenCalledWith(expect.anything(), 'org-1', 'DO', 'E32', '', expect.any(String));
    // The new number's expiry travels with it, for the e-CF to declare (QA-06).
    expect(saved).toMatchObject({ fiscalNumber: 'E320000000042', fiscalSequence: 42, fiscalNumberExpiresAt: '2099-12-31' });
    expect(rejections.reissue).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ fiscalNumber: 'E320000000042' }));
  });

  it('reads the expiry stamped on the ticket, and the range only for a ticket from before it was (QA-06)', async () => {
    const stamped = harness(true);
    stamped.sale.fiscalNumberExpiresAt = '2027-06-30';
    await stamped.service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido' }, 'sup-1');
    expect(stamped.rejections.expiryOfNumber).not.toHaveBeenCalled();
    expect(stamped.rejections.mayReuseNumber).toHaveBeenCalledWith(expect.anything(), UnreceivedCause.REJECTED, '2027-06-30', expect.any(String));

    const legacy = harness(true);
    await legacy.service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido' }, 'sup-1');
    expect(legacy.rejections.expiryOfNumber).toHaveBeenCalled();
  });

  it('checks the corrected document against the regime before the reissue commits (QA-05)', async () => {
    const { service, submissions } = harness(true);
    submissions.assertPosSaleIssuable.mockRejectedValueOnce(Object.assign(new Error('refused'), { messageKey: 'einvoicing.document_refused_before_numbering' }));
    await expect(service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido' }, 'sup-1')).rejects.toMatchObject({
      messageKey: 'einvoicing.document_refused_before_numbering',
    });
    expect(submissions.assertPosSaleIssuable).toHaveBeenCalledWith(expect.objectContaining({ id: 'sale-1' }), expect.anything());
    // Refused inside the transaction: nothing after the check runs, so nothing is sent.
    expect(submissions.processPosSale).not.toHaveBeenCalled();
  });

  it('of a ticket issued on paper, renumbers the e-CF that replaces it and never the ticket (R-03)', async () => {
    const { service, rejections, submissions } = harness(false, { sale: paper, submission: replacing });
    const saved = (await service.reissueSale('org-1', 'sale-1', { reason: 'RNC corregido', customerTaxId: '131246796', customerName: 'Comprador SRL' }, 'sup-1')) as PosSale;
    expect(saved).toMatchObject({ ...paper, customerTaxId: '131246796', customerTaxIdType: 'RNC', customerTaxIdCountry: 'DO' });
    expect(rejections.assertBuyerQualifies).toHaveBeenCalledWith('DO', 'E32', { taxId: '131246796', type: 'RNC', country: 'DO' });
    expect(rejections.reissueReplacement).toHaveBeenCalledWith(
      expect.anything(),
      'org-1',
      expect.objectContaining({ submission: expect.objectContaining(replacing) }),
      expect.objectContaining({ actorUserId: 'sup-1', reason: 'RNC corregido' }),
    );
    expect(rejections.redraw).not.toHaveBeenCalled();
    expect(rejections.reissue).not.toHaveBeenCalled();
    expect(submissions.assertPosSaleIssuable).toHaveBeenCalled();
  });
});
