import { FiscalRejectionService } from './fiscal-rejection.service';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRejectionResolution, FiscalSubmissionRejection } from '../entities/fiscal-submission-rejection.entity';
import { sequenceConsumedOf } from '../regimes/do/dgii-transport.service';

describe('FiscalRejectionService (audit 2026-12-12, N-02)', () => {
  const ranges = { releaseUnspent: jest.fn(async () => undefined), drawNext: jest.fn() };
  const service = new FiscalRejectionService({} as never, ranges as never);

  beforeEach(() => jest.clearAllMocks());

  it('reuses a number only where the authority said it did not consume it, and before it expires', () => {
    expect(service.mayReuseNumber({ sequenceConsumed: false }, '2026-12-31', '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: false }, null, '2026-12-12')).toBe(true);
    expect(service.mayReuseNumber({ sequenceConsumed: false }, '2026-12-11', '2026-12-12')).toBe(false);
    expect(service.mayReuseNumber({ sequenceConsumed: true }, '2026-12-31', '2026-12-12')).toBe(false);
    // The authority did not say: spent.
    expect(service.mayReuseNumber({ sequenceConsumed: null }, '2026-12-31', '2026-12-12')).toBe(false);
  });

  it('refuses a document that is not rejected', async () => {
    const manager: any = {
      query: jest.fn(async () => [{ id: 'sub-1' }]),
      findOneOrFail: jest.fn(async () => ({ id: 'sub-1', status: FiscalSubmissionStatus.ACCEPTED })),
    };
    await expect(service.lockRejected(manager, 'org-1', { invoiceId: 'inv-1' })).rejects.toMatchObject({ messageKey: 'einvoicing.rejection.not_rejected' });
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('archives the attempt as it was sent and answered', async () => {
    const manager: any = { create: jest.fn((_e, value) => value), save: jest.fn(async (_e, value) => value) };
    const rejectedAt = new Date('2026-12-10T10:00:00Z');
    const archived = await service.archive(manager, {
      id: 'sub-1', organizationId: 'org-1', invoiceId: 'inv-1', fiscalNumber: 'E310000000002', documentType: 'E31',
      trackingId: 'trk', documentKey: 'abc123', payload: '<ECF/>', messages: ['Rechazado'], response: { estado: 'Rechazado' },
      sequenceConsumed: false, respondedAt: rejectedAt,
    } as FiscalSubmission);
    expect(archived).toMatchObject({
      submissionId: 'sub-1', invoiceId: 'inv-1', posSaleId: null, fiscalNumber: 'E310000000002', trackingId: 'trk',
      payload: '<ECF/>', messages: ['Rechazado'], sequenceConsumed: false, rejectedAt, resolution: null,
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
      status: FiscalSubmissionStatus.PENDING, attempts: 0, payload: null, trackingId: null, documentKey: null,
      signatureTime: null, sequenceConsumed: null, messages: [], sentAt: null, respondedAt: null,
    }));
  });

  it('an annulment gives an unspent number back to its range, and nothing otherwise', async () => {
    const manager: any = { update: jest.fn(async () => undefined) };
    const submission = { id: 'sub-1', organizationId: 'org-1' } as FiscalSubmission;
    const rejection = { id: 'rej-1', organizationId: 'org-1' } as FiscalSubmissionRejection;
    const release = { countryCode: 'DO', documentType: 'E31', series: '', sequence: 4, fiscalNumber: 'E310000000004', validUntil: '2027-12-31' };
    expect(await service.annul(manager, submission, rejection, { actorUserId: null, organizationId: 'org-1', release })).toEqual({ released: true });
    expect(ranges.releaseUnspent).toHaveBeenCalledWith(manager, expect.objectContaining({ organizationId: 'org-1', sequence: 4, fiscalNumber: 'E310000000004', submissionId: 'sub-1' }));
    ranges.releaseUnspent.mockClear();
    expect(await service.annul(manager, submission, rejection, { actorUserId: null, organizationId: 'org-1', release: null })).toEqual({ released: false });
    expect(ranges.releaseUnspent).not.toHaveBeenCalled();
  });

  it('a type that names the buyer still needs a valid one', () => {
    expect(() => service.assertBuyerQualifies('DO', 'E31', '123')).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E32', null)).not.toThrow();
  });

  it('a foreign document never qualifies the buyer for a crédito fiscal, whatever its digits (QA-04)', () => {
    expect(() => service.assertBuyerQualifies('DO', 'E31', '130456781', 'DO')).not.toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E31', '130456781', 'XX')).toThrow();
    expect(() => service.assertBuyerQualifies('DO', 'E46', 'X1234567', 'XX')).not.toThrow();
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
