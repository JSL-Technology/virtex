import { FiscalSubmissionService, WAITS_FOR_EARLIER } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalSubmissionReconciler } from './fiscal-submission.reconciler';
import { RECOVERY_PROBES } from './contingency-recovery';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRegimeAdapter, FiscalTransmissionResult } from '../regimes/fiscal-regime.types';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * R-09: after the authority could not be reached, what was owed is sent in the order it was issued,
 * the first few before the rest, and the rest once the authority has decided on one of them (DGII,
 * «Estándares de Comportamiento Esperado en la Integración», §5.2). Driven against PostgreSQL with a
 * regime adapter that records what it is asked to send; the real authority is never simulated.
 */
describeWithDb('Recovery after an outage, against PostgreSQL (R-09)', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let customerId: string;
  let service: FiscalSubmissionService;
  let reconciler: FiscalSubmissionReconciler;
  let sent: string[];
  let asked: string[];
  let onTransmit: (number: string) => FiscalTransmissionResult;
  let onStatus: (handle: string) => FiscalTransmissionResult;
  let available: boolean | null;
  let numbers: Map<string, string>;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'MX',
    regime: 'CFDI 4.0',
    build: async (context) => ({ payload: `<cfdi n="${context.invoice?.fiscalNumber}"/>`, contentType: 'application/xml', documentKey: null }),
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => ({ ...document, payload: document.payload.replace('/>', ' Sello="x"/>') }),
    transmit: async (document) => {
      const number = /n="([^"]+)"/.exec(document.payload)?.[1] ?? '?';
      sent.push(number);
      return onTransmit(number);
    },
    checkStatus: async (handle) => {
      asked.push(handle);
      return onStatus(handle);
    },
    authorityAvailable: async () => available,
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'MX' ? adapter : null) };

  /** An issued invoice and its obligation to be transmitted, in the order of the calls. */
  const issue = async (number: string): Promise<string> => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-12-20', '2026-12-20', 100, 16, 116, 116, 1, $4, 'Pending', $5, 'MXN')`,
      [id, organizationId, `QA-R09-${id.slice(0, 8)}`, customerId, number],
    );
    await db.uow.within(organizationId, () => db.uow.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: number } as never, 'MX', manager)));
    numbers.set(id, number);
    return id;
  };
  const submission = async (invoiceId: string) =>
    (await db.admin.query(`SELECT id, status, attempts, notice, next_attempt_at, payload, tracking_id FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0];
  const outage = async () =>
    (await db.admin.query(`SELECT unreachable_since, unreachable_at, recovered_at FROM fiscal_authority_reachability WHERE organization_id = $1 AND country_code = 'MX'`, [organizationId]))[0] ?? null;
  /** Documents issued while the authority is down, each found it unreachable on its own attempt. */
  const owedFromOutage = async (count: number, prefix: string): Promise<string[]> => {
    onTransmit = () => ({ status: 'CONTINGENCY', messages: ['caída'] });
    const ids: string[] = [];
    for (let n = 1; n <= count; n++) {
      const id = await issue(`${prefix}${n}`);
      await service.processSubmission((await submission(id)).id, organizationId, { inQueueOrder: true });
      ids.push(id);
    }
    return ids;
  };
  const due = (ids: string[]) => db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = ANY($1)`, [ids]);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    service = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
    reconciler = new FiscalSubmissionReconciler(service, db.uow, {} as never, {} as never);
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'einv-r09');
    await db.admin.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    sent = [];
    asked = [];
    available = null;
    numbers = new Map();
    onStatus = () => ({ status: 'ACCEPTED', messages: [] });
  });

  afterEach(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await deleteTestOrganizations(db.admin, organizationId);
  });

  afterAll(() => dropTestOrganization(db.admin, undefined));

  it('a document issued while earlier ones are owed is sealed, waits behind them, and spends no attempt', () =>
    db.asTenant(organizationId, async () => {
      await owedFromOutage(2, 'A-');
      expect(await outage()).toMatchObject({ unreachable_since: expect.any(Date), unreachable_at: expect.any(Date) });
      sent = [];

      // Right after its commit, the authority back or not: sealed for the buyer, not sent ahead.
      onTransmit = () => ({ status: 'ACCEPTED', trackingId: 'T-B', messages: [] });
      const later = await issue('B-1');
      const after = await service.process(later, organizationId);
      expect(sent).toEqual([]);
      expect(after?.status).toBe(FiscalSubmissionStatus.PENDING);
      const stored = await submission(later);
      expect(stored.payload).toContain('Sello="x"');
      expect(stored).toMatchObject({ status: 'PENDING', attempts: 0, next_attempt_at: null });
      expect(stored.notice).toMatchObject({ messageKey: WAITS_FOR_EARLIER, params: { count: 2 } });
    }));

  it('the queue is read in the order the documents were issued, the questions about received ones first', () =>
    db.asTenant(organizationId, async () => {
      const [older, newer] = await owedFromOutage(2, 'Q-');
      // Their retries fell the other way round: the newer one is due earlier.
      await db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = now() - interval '1 minute' WHERE invoice_id = $1`, [older]);
      await db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = now() - interval '9 minutes' WHERE invoice_id = $1`, [newer]);
      onTransmit = () => ({ status: 'PENDING', trackingId: 'T-S', messages: [] });
      const received = await issue('S-1');
      await service.processSubmission((await submission(received)).id, organizationId, { inQueueOrder: true });
      await due([received]);

      const queue = await service.findDue(organizationId);
      expect(queue.map((row) => numbers.get(row.invoiceId as string))).toEqual(['S-1', 'Q-1', 'Q-2']);

      // Read in batches, each one after where the last ended.
      const first = await service.findDue(organizationId, 2);
      const last = first[first.length - 1];
      const rest = await service.findDue(organizationId, 2, { poll: last.status === FiscalSubmissionStatus.SENT, queuedAt: last.queuedAt, id: last.id });
      expect([...first, ...rest].map((row) => numbers.get(row.invoiceId as string))).toEqual(['S-1', 'Q-1', 'Q-2']);
    }));

  it('probing: only the oldest few are sent, and the rest once the authority decides on one of them', () =>
    db.asTenant(organizationId, async () => {
      const owed = await owedFromOutage(RECOVERY_PROBES + 2, 'P-');
      await due(owed);
      const later = await issue('L-1');
      await service.process(later, organizationId);
      sent = [];

      // The authority's status portal says it is up; every owed document is due.
      available = true;
      let tracking = 0;
      onTransmit = () => ({ status: 'PENDING', trackingId: `T-${++tracking}`, messages: [] });
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(sent).toEqual(['P-1', 'P-2', 'P-3']);
      expect((await submission(owed[3])).status).toBe('CONTINGENCY');
      expect(await outage()).toMatchObject({ unreachable_at: expect.any(Date) });

      // Another pass before any verdict: the probes are asked about; nothing more is sent.
      onStatus = () => ({ status: 'PENDING', messages: ['En proceso'] });
      await db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE organization_id = $1 AND status = 'SENT'`, [organizationId]);
      sent = [];
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(asked).toHaveLength(RECOVERY_PROBES);
      expect(sent).toEqual([]);

      // The authority accepts a probe: the outage is over, and the rest goes, oldest first, then the
      // document issued after them.
      onStatus = () => ({ status: 'ACCEPTED', messages: [] });
      await db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE organization_id = $1 AND status = 'SENT'`, [organizationId]);
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(sent).toEqual(['P-4', 'P-5', 'L-1']);
      expect(await outage()).toMatchObject({ unreachable_since: null, unreachable_at: null, recovered_at: expect.any(Date) });
    }));

  it('with no word from a status portal, the oldest is tried at its own time and nothing issued later goes first', () =>
    db.asTenant(organizationId, async () => {
      const [head] = await owedFromOutage(2, 'H-');
      const later = await issue('N-1');
      await service.process(later, organizationId);
      sent = [];
      onTransmit = () => ({ status: 'ACCEPTED', trackingId: 'T-N', messages: [] });

      // The oldest is not due yet: the later one is due, and waits behind it.
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(sent).toEqual([]);
      expect((await submission(later)).status).toBe('PENDING');

      // Its time comes: it goes first; the authority accepts it on the spot, and the rest follows.
      await due([head]);
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(sent).toEqual(['H-1', 'H-2', 'N-1']);
    }));

  it('found unreachable again while draining, it probes again rather than send the backlog into an outage', () =>
    db.asTenant(organizationId, async () => {
      const owed = await owedFromOutage(RECOVERY_PROBES + 3, 'D-');
      await due(owed);
      available = true;
      onTransmit = (number) => (number === 'D-1' ? { status: 'ACCEPTED', trackingId: 'T-D1', messages: [] } : { status: 'CONTINGENCY', messages: ['caída'] });
      sent = [];
      await reconciler.reconcileTenant(organizationId, new Set());
      // The first was accepted (the outage ended), the second found it down again: the pass stops.
      expect(sent).toEqual(['D-1', 'D-2']);
      expect(await outage()).toMatchObject({ unreachable_at: expect.any(Date) });

      // Next pass: probing again, the oldest few only.
      await due(owed);
      sent = [];
      onTransmit = (number) => ({ status: 'PENDING', trackingId: `T-${number}`, messages: [] });
      await reconciler.reconcileTenant(organizationId, new Set());
      expect(sent).toEqual(['D-2', 'D-3', 'D-4']);
    }));

  it('a verdict on a document sent before the latest outage does not end it', () =>
    db.asTenant(organizationId, async () => {
      const conduct = new AuthorityConductService(db.uow);
      await conduct.markUnreachable(organizationId, 'MX');
      const { unreachable_at: latest } = await outage();
      expect(await conduct.markAnswered(organizationId, 'MX', new Date(new Date(latest).getTime() - 1000))).toBe(false);
      expect(await conduct.outage(organizationId, 'MX')).not.toBeNull();
      expect(await conduct.markAnswered(organizationId, 'MX', new Date(new Date(latest).getTime() + 1000))).toBe(true);
      expect(await conduct.outage(organizationId, 'MX')).toBeNull();
    }));

  afterAll(() => db?.close());
});
