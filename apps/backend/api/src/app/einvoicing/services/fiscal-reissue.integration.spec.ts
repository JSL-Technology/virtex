import { FiscalSubmissionService, visibleSubmission } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalRejectionService } from './fiscal-rejection.service';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRegimeAdapter, FiscalRegimeContext, FiscalTransmissionResult } from '../regimes/fiscal-regime.types';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';
import { REISSUED_COUNTS } from '../../database/migrations/support/fiscal-attempts-1790132650000';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';

/**
 * A corrected document is sent the moment it is reissued.
 *
 * Reissuing set the submission's count of attempts back to zero, and that count numbers the claims
 * the ledger of exchanges is keyed by: the corrected document's first claims met the numbers the
 * rejected one had already used, were taken for stolen claims and thrown away. Nothing was sent and
 * nothing was said; the document went out five minutes later for every attempt the rejected one had
 * had. The count goes on now, and what is measured per document is measured from where it stood.
 */
describeWithDb('a reissued document is sent at once, whatever its rejected predecessor went through', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let customerId: string;
  let service: FiscalSubmissionService;
  let rejections: FiscalRejectionService;
  let answers: FiscalTransmissionResult[] = [];
  /** What the regime was told of each transmission it was asked to make. */
  let asked: Array<Pick<FiscalRegimeContext, 'attempt' | 'priorDelivery'>> = [];

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'DO',
    regime: 'DGII e-CF',
    reconcilesBeforeResend: true,
    build: async () => ({ payload: '<ECF/>', contentType: 'application/xml', documentKey: null }),
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => ({ ...document, payload: `<ECF><Signature/>${asked.length}</ECF>` }),
    restoreSealed: (stored) => ({ payload: stored.payload, contentType: 'application/xml', documentKey: stored.documentKey }),
    transmit: async (_document, context) => {
      asked.push({ attempt: context.attempt, priorDelivery: context.priorDelivery });
      return answers.shift() as FiscalTransmissionResult;
    },
    checkStatus: async () => answers.shift() as FiscalTransmissionResult,
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };

  const REJECTED: FiscalTransmissionResult = { status: 'REJECTED', trackingId: 'TRK-1', messages: ['Rechazado'] };
  const ACCEPTED: FiscalTransmissionResult = { status: 'ACCEPTED', trackingId: 'TRK-2', messages: [] };
  const UNREACHABLE: FiscalTransmissionResult = { status: 'CONTINGENCY', messages: [], delivery: 'NOT_DELIVERED' as never };
  const UNCERTAIN: FiscalTransmissionResult = { status: 'UNKNOWN', messages: [], delivery: 'UNKNOWN' as never };

  const invoice = async () => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-19', '2026-12-19', 100, 18, 118, 118, 1, $4, 'Pending', $5, 'DOP')`,
      [id, organizationId, `REI-${id.slice(0, 8)}`, customerId, `E31${id.replace(/\D/g, '').padEnd(10, '0').slice(0, 10)}`],
    );
    await db.uow.within(organizationId, () => db.uow.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: 'E310000000001' } as never, 'DO', manager)));
    return id;
  };
  const submissionOf = (invoiceId: string) => db.admin.getRepository(FiscalSubmission).findOneOrFail({ where: { invoiceId, organizationId } });
  const due = (invoiceId: string) => db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [invoiceId]);
  /** Sent once for each answer, each as soon as it falls due. */
  const run = async (invoiceId: string, ...given: FiscalTransmissionResult[]) => {
    for (const answer of given) {
      answers = [answer];
      await due(invoiceId);
      await service.process(invoiceId, organizationId);
    }
    return submissionOf(invoiceId);
  };
  const reissue = (invoiceId: string, fiscalNumber: string) =>
    db.uow.within(organizationId, () => db.uow.transaction(async (manager) => {
      const { submission, cause } = await rejections.lockUnreceived(manager, organizationId, { invoiceId });
      const archived = await rejections.archive(manager, submission, cause);
      await rejections.reissue(manager, submission, archived, { fiscalNumber, documentType: 'E31', actorUserId: null, reason: 'Corregido' });
    }));
  const ledger = async (invoiceId: string): Promise<number[]> =>
    (
      await db.admin.query(
        `SELECT a.attempt FROM fiscal_submission_attempts a JOIN fiscal_submissions s ON s.id = a.submission_id
          WHERE s.invoice_id = $1 AND a.kind = 'TRANSMIT' ORDER BY a.started_at`,
        [invoiceId],
      )
    ).map((row: { attempt: number }) => row.attempt);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'einv-reissue');
    await db.admin.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    service = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key, translate: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
    rejections = new FiscalRejectionService(db.uow, {} as never);
  });

  beforeEach(() => {
    asked = [];
  });

  afterAll(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_submission_rejections WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('is transmitted on its first claim, as a document nobody has sent before', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      expect((await run(id, REJECTED)).status).toBe(FiscalSubmissionStatus.REJECTED);
      await reissue(id, 'E310000000002');
      asked = [];

      const accepted = await run(id, ACCEPTED);

      expect(accepted.status).toBe(FiscalSubmissionStatus.ACCEPTED);
      // Its own first attempt: the rejected one's delivery is not taken for its own.
      expect(asked).toEqual([{ attempt: 1, priorDelivery: 'NONE' }]);
      expect(await ledger(id)).toEqual([1, 2]);
      expect(visibleSubmission(accepted).attempts).toBe(1);
    }));

  it('is transmitted at once after a rejected document that took several attempts, with a budget of its own', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      await run(id, UNREACHABLE, UNREACHABLE, REJECTED);
      await reissue(id, 'E310000000003');

      const waiting = await run(id, UNREACHABLE);
      expect(waiting.status).toBe(FiscalSubmissionStatus.CONTINGENCY);
      // The first interval of a first attempt — ten minutes —, not the fourth of a long outage.
      const minutes = ((waiting.nextAttemptAt as Date).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(8);
      expect(minutes).toBeLessThan(12);

      expect((await run(id, ACCEPTED)).status).toBe(FiscalSubmissionStatus.ACCEPTED);
      expect(await ledger(id)).toEqual([1, 2, 3, 4, 5]);
    }));

  it('is not sent blind a second time once ITS fate is in doubt', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      await run(id, REJECTED);
      await reissue(id, 'E310000000004');
      asked = [];
      await run(id, UNCERTAIN, ACCEPTED);
      expect(asked).toEqual([
        { attempt: 1, priorDelivery: 'NONE' },
        { attempt: 2, priorDelivery: 'POSSIBLY_DELIVERED' },
      ]);
    }));

  it('one reissued before the count stopped going back is freed by the migration', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      await run(id, UNREACHABLE, REJECTED);
      await reissue(id, 'E310000000005');
      // As the old reissue left it, with one claim already lost.
      await db.admin.query(`UPDATE fiscal_submissions SET attempts = 1, attempts_before = 0 WHERE invoice_id = $1`, [id]);

      // Over this company only: the other suites share the database.
      for (const count of REISSUED_COUNTS) await db.admin.query(`${count} AND fs."organization_id" = $1`, [organizationId]);

      expect(await submissionOf(id)).toMatchObject({ attempts: 3, attemptsBefore: 2 });
      expect((await run(id, ACCEPTED)).status).toBe(FiscalSubmissionStatus.ACCEPTED);
      expect(await ledger(id)).toEqual([1, 2, 4]);
    }));

  afterAll(() => db?.close());
});
