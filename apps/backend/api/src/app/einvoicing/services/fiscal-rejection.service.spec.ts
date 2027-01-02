import { FiscalRejectionService, UnreceivedCause, unreceivedCauseSql } from './fiscal-rejection.service';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRejectionResolution, FiscalSubmissionRejection } from '../entities/fiscal-submission-rejection.entity';
import { sequenceConsumedOf } from '../regimes/do/dgii-transport.service';

describe('FiscalRejectionService (audit 2026-12-12, N-02)', () => {
  const ranges = { releaseUnspent: jest.fn(async () => undefined), drawNext: jest.fn() };
  const service = new FiscalRejectionService({} as never, ranges as never);

  beforeEach(() => jest.clearAllMocks());

  it('reuses a number only where the authority said it did not consume it, and before it expires', () => {
    const rejected = UnreceivedCause.REJECTED;
    expect(service.mayReuseNumber({ sequenceConsumed: false }, rejected, '2026-12-31', '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: false }, rejected, null, '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: false }, rejected, '2026-12-11', '2026-12-12')).toBe(false);
    expect(service.mayReuseNumber({ sequenceConsumed: true }, rejected, '2026-12-31', '2026-12-12')).toBe(false);
    // The authority did not say: spent.
    expect(service.mayReuseNumber({ sequenceConsumed: null }, rejected, '2026-12-31', '2026-12-12')).toBe(false);
  });

  it('a number the authority never received is unspent, until it expires (QA-05)', () => {
    const never = UnreceivedCause.NEVER_DELIVERED;
    // Nothing was sent, so nobody said anything about the sequence: it is still the company's.
    expect(service.mayReuseNumber({ sequenceConsumed: null }, never, '2026-12-31', '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: null }, never, null, '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: null }, never, '2026-12-11', '2026-12-12')).toBe(false);
  });

  it('refuses a document the authority holds, or may hold', async () => {
    const manager: any = {
      query: jest.fn(async (sql: string) => (sql.includes('FOR UPDATE') ? [{ id: 'sub-1' }] : [{ cause: null }])),
      findOneOrFail: jest.fn(async () => ({ id: 'sub-1', organizationId: 'org-1', status: FiscalSubmissionStatus.ACCEPTED })),
    };
    await expect(service.lockUnreceived(manager, 'org-1', { invoiceId: 'inv-1' })).rejects.toMatchObject({
      messageKey: 'einvoicing.rejection.not_rejected',
      params: { status: FiscalSubmissionStatus.ACCEPTED },
    });
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('locks a document refused before it left, with its cause (QA-05)', async () => {
    const submission = {
      id: 'sub-1', organizationId: 'org-1', status: FiscalSubmissionStatus.ERROR, reviewRequiredAt: new Date(),
      refusal: { issues: [], at: '2026-12-15T09:30:00.000Z' }, trackingId: null, sentAt: null,
    };
    const manager: any = {
      query: jest.fn(async (sql: string) => (sql.includes('FOR UPDATE') ? [{ id: 'sub-1' }] : [{ cause: UnreceivedCause.NEVER_DELIVERED }])),
      findOneOrFail: jest.fn(async () => submission),
    };
    await expect(service.lockUnreceived(manager, 'org-1', { posSaleId: 'sale-1' })).resolves.toEqual({ submission, cause: UnreceivedCause.NEVER_DELIVERED });
    expect(manager.query.mock.calls[0][0]).toContain('"pos_sale_id" = $2');
  });

  it('answers from the row what the row settles, and asks the ledger only of a candidate (QA-05)', async () => {
    const manager: any = { query: jest.fn(async () => [{ cause: UnreceivedCause.NEVER_DELIVERED }]) };
    const base = {
      id: 'sub-1', organizationId: 'org-1', status: FiscalSubmissionStatus.ERROR, reviewRequiredAt: new Date(),
      refusal: { issues: [], at: '2026-12-15T09:30:00.000Z' }, trackingId: null, sentAt: null,
    } as unknown as FiscalSubmission;
    await expect(service.causeOf(manager, { ...base, status: FiscalSubmissionStatus.REJECTED } as FiscalSubmission)).resolves.toBe(UnreceivedCause.REJECTED);
    for (const over of [
      { status: FiscalSubmissionStatus.ACCEPTED },
      { status: FiscalSubmissionStatus.UNKNOWN },
      { reviewRequiredAt: null },
      { refusal: null },
      { trackingId: 'trk' },
      { sentAt: new Date() },
    ]) {
      await expect(service.causeOf(manager, { ...base, ...over } as FiscalSubmission)).resolves.toBeNull();
    }
    expect(manager.query).not.toHaveBeenCalled();
    await expect(service.causeOf(manager, base)).resolves.toBe(UnreceivedCause.NEVER_DELIVERED);
    expect(manager.query).toHaveBeenCalledTimes(1);
  });

  it('a document counts as never delivered only on the evidence that nothing left (QA-05)', () => {
    const sql = unreceivedCauseSql('fs');
    // Handed to a person, refused by the rules, no handle, no send, no transmission since it last changed.
    for (const condition of [
      `fs."status" = 'ERROR'`,
      `fs."review_required_at" IS NOT NULL`,
      `fs."refusal" IS NOT NULL`,
      `fs."tracking_id" IS NULL`,
      `fs."sent_at" IS NULL`,
      `a."kind" = 'TRANSMIT'`,
      `max(r."created_at")`,
    ]) {
      expect(sql).toContain(condition);
    }
  });

  it('archives the attempt as it was sent and answered', async () => {
    const manager: any = { create: jest.fn((_e, value) => value), save: jest.fn(async (_e, value) => value) };
    const rejectedAt = new Date('2026-12-10T10:00:00Z');
    const archived = await service.archive(manager, {
      id: 'sub-1', organizationId: 'org-1', invoiceId: 'inv-1', fiscalNumber: 'E310000000002', documentType: 'E31',
      trackingId: 'trk', documentKey: 'abc123', payload: '<ECF/>', messages: ['Rechazado'], response: { estado: 'Rechazado' },
      sequenceConsumed: false, respondedAt: rejectedAt,
    } as FiscalSubmission, UnreceivedCause.REJECTED);
    expect(archived).toMatchObject({
      cause: UnreceivedCause.REJECTED, refusal: null,
      submissionId: 'sub-1', invoiceId: 'inv-1', posSaleId: null, fiscalNumber: 'E310000000002', trackingId: 'trk',
      payload: '<ECF/>', messages: ['Rechazado'], sequenceConsumed: false, rejectedAt, resolution: null,
    });
  });

  it('archives a document refused before it left with the reasons, dated when they were found (QA-05)', async () => {
    const manager: any = { create: jest.fn((_e, value) => value), save: jest.fn(async (_e, value) => value) };
    const refusal = { issues: [{ field: 'ITBIS1', messageKey: 'einvoicing.ecf.free_zone_without_itbis' }], at: '2026-12-15T09:30:00.000Z' };
    const archived = await service.archive(manager, {
      id: 'sub-2', organizationId: 'org-1', invoiceId: 'inv-2', fiscalNumber: 'E440000000001', documentType: 'E44',
      messages: [], refusal, reviewRequiredAt: new Date('2026-12-15T09:31:00Z'),
    } as unknown as FiscalSubmission, UnreceivedCause.NEVER_DELIVERED);
    expect(archived).toMatchObject({
      cause: UnreceivedCause.NEVER_DELIVERED, refusal, trackingId: null, payload: null,
      rejectedAt: new Date('2026-12-15T09:30:00.000Z'),
    });
  });

  it('a reissue resets the submission to send the corrected document, with nothing of the rejected one on it', async () => {
    const manager: any = { update: jest.fn(async () => undefined) };
    await service.reissue(manager, { id: 'sub-1', organizationId: 'org-1' } as FiscalSubmission, { id: 'rej-1', organizationId: 'org-1' } as FiscalSubmissionRejection, {
      fiscalNumber: 'E310000000002', documentType: 'E31', actorUserId: 'u-1', reason: ' RNC corregido ',
    });
    expect(manager.update).toHaveBeenCalledWith(FiscalSubmissionRejection, { id: 'rej-1', organizationId: 'org-1' }, expect.objectContaining({
      resolution: FiscalRejectionResolution.REISSUED, resolvedFiscalNumber: 'E310000000002', resolvedBy: 'u-1', resolutionReason: 'RNC corregido',
    }));
    expect(manager.update).toHaveBeenCalledWith(FiscalSubmission, { id: 'sub-1', organizationId: 'org-1' }, expect.objectContaining({
      status: FiscalSubmissionStatus.PENDING, payload: null, trackingId: null, documentKey: null,
      signatureTime: null, sequenceConsumed: null, messages: [], sentAt: null, respondedAt: null, refusal: null,
      // Its retries start over from where the count stands; the count itself, which numbers the
      // claims, does not go back: set to zero, the corrected document's first sends were lost.
      attemptsBefore: expect.any(Function),
    }));
    expect(manager.update.mock.calls[1][2]).not.toHaveProperty('attempts');
  });

  it('an annulment gives an unspent number back to its range, and nothing otherwise', async () => {
    const manager: any = { update: jest.fn(async () => undefined) };
    const submission = { id: 'sub-1', organizationId: 'org-1' } as FiscalSubmission;
    const rejection = { id: 'rej-1', organizationId: 'org-1' } as FiscalSubmissionRejection;
    const release = { countryCode: 'DO', documentType: 'E31', series: '', sequence: 4, fiscalNumber: 'E310000000004', validUntil: '2027-12-31' };
    const locked = { submission, cause: UnreceivedCause.REJECTED };
    expect(await service.annul(manager, locked, rejection, { actorUserId: null, organizationId: 'org-1', release })).toEqual({ released: true });
    expect(ranges.releaseUnspent).toHaveBeenCalledWith(manager, expect.objectContaining({ organizationId: 'org-1', sequence: 4, fiscalNumber: 'E310000000004', submissionId: 'sub-1' }));
    ranges.releaseUnspent.mockClear();
    expect(await service.annul(manager, locked, rejection, { actorUserId: null, organizationId: 'org-1', release: null })).toEqual({ released: false });
    expect(ranges.releaseUnspent).not.toHaveBeenCalled();
    // A rejected submission stays rejected: that is what keeps it out of every report.
    expect(manager.update).not.toHaveBeenCalledWith(FiscalSubmission, expect.anything(), expect.anything());
  });

  it('withdrawing a document never sent closes its submission for good, with nothing left to review (QA-05)', async () => {
    const manager: any = { update: jest.fn(async () => undefined) };
    const submission = { id: 'sub-2', organizationId: 'org-1', fiscalNumber: 'E440000000001' } as FiscalSubmission;
    const rejection = { id: 'rej-2', organizationId: 'org-1' } as FiscalSubmissionRejection;
    await service.annul(manager, { submission, cause: UnreceivedCause.NEVER_DELIVERED }, rejection, { actorUserId: 'u-1', organizationId: 'org-1', release: null });
    expect(manager.update).toHaveBeenCalledWith(FiscalSubmission, { id: 'sub-2', organizationId: 'org-1' }, {
      status: FiscalSubmissionStatus.WITHDRAWN, reviewRequiredAt: null, nextAttemptAt: null,
    });
  });

  const stated = (taxId: string | null, type: string | null = null, country: string | null = null) => ({ taxId, type, country });

  it('a type that names the buyer still needs a valid one', () => {
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('123', 'RNC', 'DO'))).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E32', stated(null))).not.toThrow();
  });

  it('a foreign document never qualifies the buyer for a crédito fiscal, whatever its digits (QA-04)', () => {
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('130456781', 'RNC', 'DO'))).not.toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('130456781', 'PASSPORT', 'XX'))).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E46', stated('X1234567', 'PASSPORT', 'XX'))).not.toThrow();
  });

  it('reads which document the buyer holds from the document, not from the number (L-8c)', () => {
    // An RNC's digits with no document beside them, and a cédula's digits frozen as an RNC.
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('130456781'))).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('00114272362', 'RNC', 'DO'))).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E31', stated('00114272362', 'CEDULA', 'DO'))).not.toThrow();
  });
});

describe('secuenciaUtilizada, as the DGII writes it', () => {
  it('reads the boolean, the words, and nothing else', () => {
    expect(sequenceConsumedOf({ secuenciaUtilizada: false })).toBe(false);
    expect(sequenceConsumedOf({ SecuenciaUtilizada: true })).toBe(true);
    expect(sequenceConsumedOf({ secuenciaUtilizada: 'false' })).toBe(false);
    expect(sequenceConsumedOf({ secuenciaUtilizada: ' True ' })).toBe(true);
    expect(sequenceConsumedOf({ secuenciaUtilizada: 0 })).toBeNull();
    expect(sequenceConsumedOf({ estado: 'Rechazado' })).toBeNull();
    expect(sequenceConsumedOf(null)).toBeNull();
    expect(sequenceConsumedOf('<html/>')).toBeNull();
  });
});
