import { FiscalSubmissionService } from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalDelivery } from '../entities/fiscal-submission-attempt.entity';
import { FiscalRegimeAdapter, FiscalRegimeContext, FiscalTransmissionResult } from '../regimes/fiscal-regime.types';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../../common/database/testing/integration-db';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * Audit 2026-12-13, H-02 — the outbox never sends a comprobante twice because it could not tell
 * whether the first one arrived, and never calls a comprobante rejected because a question about
 * it went unanswered.
 *
 * Against PostgreSQL, with a regime double that reconciles before it resends (as the DGII adapter
 * does). What the double answers is scripted per call; what it was told (`priorDelivery`,
 * `retransmissionAuthorized`) is recorded, so the tests can see the outbox asked it to reconcile.
 * Every scenario is checked on what PERSISTS: the row, the attempts ledger and the transition
 * history — what a restarted process would find.
 */
describeWithDb('fiscal outbox reconciliation (audit 2026-12-13, H-02), against PostgreSQL', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let customerId: string;
  let service: FiscalSubmissionService;
  /** What the regime answers on each transmission, in turn. */
  let script: Array<(context: FiscalRegimeContext) => Promise<FiscalTransmissionResult>>;
  let statusScript: Array<() => Promise<FiscalTransmissionResult>>;
  let told: Array<Pick<FiscalRegimeContext, 'priorDelivery' | 'retransmissionAuthorized' | 'attempt'>>;
  let transmissions: number;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'MX',
    regime: 'CFDI 4.0',
    reconcilesBeforeResend: true,
    isAuthorityHandle: (handle) => /^[0-9a-f-]{36}$/i.test(handle),
    build: async () => ({ payload: '<cfdi/>', contentType: 'application/xml', documentKey: 'SEC123' }),
    loadCertificate: async () => ({ privateKeyPem: 'k', certificatePem: 'c' }),
    seal: (document) => ({ ...document, payload: '<cfdi Sello="x"/>' }),
    restoreSealed: (stored) => ({ payload: stored.payload, contentType: 'application/xml', documentKey: stored.documentKey }),
    transmit: async (_document, context) => {
      transmissions += 1;
      told.push({ priorDelivery: context.priorDelivery, retransmissionAuthorized: context.retransmissionAuthorized, attempt: context.attempt });
      const next = script.shift();
      if (!next) throw new Error('unexpected transmission');
      return next(context);
    },
    checkStatus: async () => {
      const next = statusScript.shift();
      if (!next) throw new Error('unexpected status query');
      return next();
    },
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'MX' ? adapter : null) };

  const invoice = async () => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-11-08', '2026-11-08', 100, 16, 116, 116, 1, $4, 'Pending', $5, 'MXN')`,
      [id, organizationId, `QA-H02-${id.slice(0, 8)}`, customerId, `H-${id.slice(0, 6)}`],
    );
    await db.uow.within(organizationId, () => db.uow.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: 'H-1' } as never, 'MX', manager)));
    return id;
  };
  const submissionOf = async (invoiceId: string): Promise<string> =>
    (await db.admin.query(`SELECT id FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0].id;
  const row = async (invoiceId: string) =>
    (
      await db.admin.query(
        `SELECT id, status, attempts, tracking_id, payload, payload_sha256, next_attempt_at, review_required_at, outcome_unknown_since,
                retransmission_authorized_at, retransmission_authorized_by, last_error
           FROM fiscal_submissions WHERE invoice_id = $1`,
        [invoiceId],
      )
    )[0];
  const attempts = async (submissionId: string) =>
    db.admin.query(
      `SELECT attempt, kind, delivery, outcome, tracking_id, finished_at, authorized_by, evidence
         FROM fiscal_submission_attempts WHERE submission_id = $1 ORDER BY started_at, attempt`,
      [submissionId],
    );
  const transitions = async (submissionId: string) =>
    db.admin.query(
      `SELECT from_status, to_status, tracking_id, attempt, reason, actor_id, review_required
         FROM fiscal_submission_transitions WHERE submission_id = $1 ORDER BY created_at`,
      [submissionId],
    );
  /** The claim (and the backoff) expires: what a restarted worker, later, would find due. */
  const dueNow = (submissionId: string) => db.admin.query(`UPDATE fiscal_submissions SET next_attempt_at = now() - interval '1 second' WHERE id = $1`, [submissionId]);

  const unknown = (reason = 'einvoicing.do.send_outcome_unknown', requiresReview = false): FiscalTransmissionResult => ({
    status: 'UNKNOWN',
    messages: [reason],
    delivery: FiscalDelivery.UNKNOWN,
    evidence: { reason },
    requiresReview,
  });

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'einv-h02');
    await db.admin.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    service = new FiscalSubmissionService(
      db.uow,
      registry as never,
      { t: (key: string) => key } as never,
      { isConfigured: async () => true } as never,
      new AuthorityConductService(db.uow),
      new SelfIssuedPurchaseRegistry(),
    );
  });

  beforeEach(() => {
    script = [];
    statusScript = [];
    told = [];
    transmissions = 0;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await purgeFiscalRecords(db.admin, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('accepted, but the answer was lost: UNKNOWN — not rejected, not resent — and the later lookup adopts the acceptance', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [
        async () => unknown(),
        // The retry: the regime is told the first send may have landed, reconciles, and adopts.
        async (context) => {
          expect(context.priorDelivery).toBe('POSSIBLY_DELIVERED');
          return { status: 'ACCEPTED', trackingId: '11111111-2222-3333-4444-555555555555', messages: ['adopted'], delivery: FiscalDelivery.NOT_DELIVERED };
        },
      ];
      const first = await service.process(id, organizationId);
      expect(first?.status).toBe(FiscalSubmissionStatus.UNKNOWN);
      const stored = await row(id);
      expect(stored).toMatchObject({ status: 'UNKNOWN', tracking_id: null });
      expect(stored.outcome_unknown_since).toBeInstanceOf(Date);
      expect(stored.review_required_at).toBeNull();
      // Asked about again on a short backoff, never left alone.
      expect(new Date(stored.next_attempt_at).getTime()).toBeGreaterThan(Date.now());

      const submissionId = stored.id;
      expect(await attempts(submissionId)).toMatchObject([{ attempt: 1, kind: 'TRANSMIT', delivery: 'UNKNOWN', outcome: 'UNKNOWN' }]);

      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED', tracking_id: '11111111-2222-3333-4444-555555555555', outcome_unknown_since: null });
      expect(told.map((t) => t.priorDelivery)).toEqual(['NONE', 'POSSIBLY_DELIVERED']);

      const history = await transitions(submissionId);
      expect(history.map((t: { to_status: string }) => t.to_status)).toEqual(['PENDING', 'UNKNOWN', 'ACCEPTED']);
      expect(history.every((t: { to_status: string }) => t.to_status !== 'REJECTED')).toBe(true);
    }));

  it('the regime throwing in the middle of an exchange (a timeout, a reset) is UNKNOWN, never REJECTED', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [
        async () => {
          throw Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
        },
      ];
      await service.process(id, organizationId);
      const stored = await row(id);
      expect(stored.status).toBe('UNKNOWN');
      expect(await attempts(stored.id)).toMatchObject([{ delivery: 'UNKNOWN', outcome: 'UNKNOWN' }]);
    }));

  it('lookups that keep failing never turn into a rejection; after a day the document is surfaced to a person, still UNKNOWN', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => unknown(), async () => unknown('einvoicing.do.lookup_failed'), async () => unknown('einvoicing.do.lookup_failed')];
      await service.process(id, organizationId);
      const submissionId = await submissionOf(id);
      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      expect(await row(id)).toMatchObject({ status: 'UNKNOWN', review_required_at: null });

      // A day has gone by without an answer: a person is told, the status does not move.
      await db.admin.query(`UPDATE fiscal_submissions SET outcome_unknown_since = now() - interval '25 hours' WHERE id = $1`, [submissionId]);
      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      const surfaced = await row(id);
      expect(surfaced.status).toBe('UNKNOWN');
      expect(surfaced.review_required_at).toBeInstanceOf(Date);
      expect(told.map((t) => t.priorDelivery)).toEqual(['NONE', 'POSSIBLY_DELIVERED', 'POSSIBLY_DELIVERED']);
      expect((await transitions(submissionId)).some((t: { to_status: string }) => t.to_status === 'REJECTED')).toBe(false);
    }));

  it('a conclusive rejection the authority holds is recorded as one', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => unknown(), async () => ({ status: 'REJECTED', trackingId: 'TRK-NO', messages: ['RFC inválido'], delivery: FiscalDelivery.NOT_DELIVERED })];
      await service.process(id, organizationId);
      const submissionId = await submissionOf(id);
      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      expect(await row(id)).toMatchObject({ status: 'REJECTED', tracking_id: 'TRK-NO' });
    }));

  it('refused credentials met while reconciling stop the exchange, but the document stays UNKNOWN, not merely owed', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => unknown(), async () => ({ status: 'NOT_CONFIGURED', messages: ['Certificado no autorizado'], delivery: FiscalDelivery.NOT_DELIVERED })];
      await service.process(id, organizationId);
      const submissionId = await submissionOf(id);
      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      const stored = await row(id);
      expect(stored.status).toBe('UNKNOWN');
      expect(stored.outcome_unknown_since).toBeInstanceOf(Date);
    }));

  it('the database fails after the authority answered: the attempt stays open, and the next worker reconciles instead of resending', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => ({ status: 'ACCEPTED', trackingId: 'TRK-LOST', messages: [], delivery: FiscalDelivery.DELIVERED })];
      // The write that would record the answer fails (the connection dropped, the process died).
      jest.spyOn(service as never, 'closeAttempt' as never).mockRejectedValueOnce(new Error('connection terminated unexpectedly') as never);
      await expect(service.process(id, organizationId)).rejects.toThrow('connection terminated unexpectedly');
      const submissionId = await submissionOf(id);
      const [open] = await attempts(submissionId);
      expect(open).toMatchObject({ attempt: 1, kind: 'TRANSMIT', finished_at: null, delivery: null });
      // Nothing was recorded as rejected, and no handle invented.
      expect(await row(id)).toMatchObject({ status: 'PENDING', tracking_id: null });

      // Restart: the claim has expired and another worker picks the document up.
      jest.restoreAllMocks();
      script = [
        async (context) => {
          expect(context.priorDelivery).toBe('POSSIBLY_DELIVERED');
          return { status: 'ACCEPTED', trackingId: 'TRK-LOST', messages: ['adopted'], delivery: FiscalDelivery.NOT_DELIVERED };
        },
      ];
      await dueNow(submissionId);
      await service.processSubmission(submissionId, organizationId);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED', tracking_id: 'TRK-LOST' });
      expect(told.map((t) => t.priorDelivery)).toEqual(['NONE', 'POSSIBLY_DELIVERED']);
    }));

  it('two workers: the one whose claim expired mid-exchange cannot write its outcome over the one that holds it now', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      const submissionId = await submissionOf(id);
      script = [
        // Worker A is slow; while it is inside the exchange its claim expires and worker B takes over.
        async () => {
          await dueNow(submissionId);
          const b = await service.processSubmission(submissionId, organizationId);
          expect(b?.status).toBe(FiscalSubmissionStatus.ACCEPTED);
          // A's answer arrives last; it must not overwrite B's.
          return { status: 'REJECTED', trackingId: 'TRK-A', messages: ['late'], delivery: FiscalDelivery.DELIVERED };
        },
        async (context) => {
          // B sees A's exchange still open in the ledger: it must reconcile, not send blind.
          expect(context.priorDelivery).toBe('POSSIBLY_DELIVERED');
          return { status: 'ACCEPTED', trackingId: 'TRK-B', messages: [], delivery: FiscalDelivery.NOT_DELIVERED };
        },
      ];
      await service.process(id, organizationId);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED', tracking_id: 'TRK-B', attempts: 2 });
      const history = await transitions(submissionId);
      expect(history.some((t: { to_status: string }) => t.to_status === 'REJECTED')).toBe(false);
    }));

  it('one claim cannot open the same exchange twice (the ledger’s uniqueness)', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => ({ status: 'ACCEPTED', trackingId: 'TRK-U', messages: [] })];
      await service.process(id, organizationId);
      const submissionId = await submissionOf(id);
      await expect(
        db.admin.query(
          `INSERT INTO fiscal_submission_attempts (organization_id, submission_id, attempt, kind) VALUES ($1, $2, 1, 'TRANSMIT')`,
          [organizationId, submissionId],
        ),
      ).rejects.toMatchObject({ code: '23505' });
    }));

  it('a long outage that never reached the authority is resent without asking, and the ledger proves why', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      const outage = (): Promise<FiscalTransmissionResult> =>
        Promise.resolve({ status: 'CONTINGENCY', messages: ['ECONNREFUSED'], delivery: FiscalDelivery.NOT_DELIVERED });
      script = [outage, outage, outage, async () => ({ status: 'ACCEPTED', trackingId: 'TRK-OK', messages: [] })];
      await service.process(id, organizationId);
      const submissionId = await submissionOf(id);
      for (let i = 0; i < 3; i += 1) {
        await dueNow(submissionId);
        await service.processSubmission(submissionId, organizationId);
      }
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED', tracking_id: 'TRK-OK' });
      expect(told.map((t) => t.priorDelivery)).toEqual(['NONE', 'NOT_DELIVERED', 'NOT_DELIVERED', 'NOT_DELIVERED']);
      expect((await attempts(submissionId)).map((a: { delivery: string }) => a.delivery)).toEqual(['NOT_DELIVERED', 'NOT_DELIVERED', 'NOT_DELIVERED', 'DELIVERED']);
    }));

  it('an uncertain document survives a restart: what is UNKNOWN in the database stays UNKNOWN for a new service', () =>
    db.asTenant(organizationId, async () => {
      const id = await invoice();
      script = [async () => unknown()];
      await service.process(id, organizationId);
      const fresh = new FiscalSubmissionService(
        db.uow,
        registry as never,
        { t: (key: string) => key } as never,
        { isConfigured: async () => true } as never,
        new AuthorityConductService(db.uow),
        new SelfIssuedPurchaseRegistry(),
      );
      const submissionId = await submissionOf(id);
      script = [async (context) => (context.priorDelivery === 'POSSIBLY_DELIVERED' ? unknown('einvoicing.do.lookup_failed') : { status: 'REJECTED', messages: ['blind'] })];
      await dueNow(submissionId);
      await fresh.processSubmission(submissionId, organizationId);
      expect((await row(id)).status).toBe('UNKNOWN');
      expect((await fresh.findDue(organizationId, 500)).map((due) => due.id)).not.toContain(submissionId); // backoff pending
      await dueNow(submissionId);
      expect((await fresh.findDue(organizationId, 500)).map((due) => due.id)).toContain(submissionId);
    }));

  describe('reconciliation by a person', () => {
    const actor = async () => newId(db.admin);

    it('authorizes a resend where nothing can be asked: recorded with who and why, consumed by one attempt', () =>
      db.asTenant(organizationId, async () => {
        const id = await invoice();
        script = [async () => unknown('einvoicing.do.cannot_reconcile_in_environment', true)];
        await service.process(id, organizationId);
        const submissionId = await submissionOf(id);
        expect((await row(id)).review_required_at).toBeInstanceOf(Date);
        const person = await actor();

        script = [
          async (context) => {
            expect(context.retransmissionAuthorized).toBe(true);
            return { status: 'ACCEPTED', trackingId: 'TRK-AUTH', messages: [] };
          },
        ];
        await expect(service.authorizeRetransmission(submissionId, organizationId, person, 'corto')).rejects.toMatchObject({
          messageKey: 'einvoicing.submission_reason_required',
        });
        await service.authorizeRetransmission(submissionId, organizationId, person, 'Verificado en el portal de la DGII: no consta recibido');

        const stored = await row(id);
        expect(stored).toMatchObject({ status: 'ACCEPTED', tracking_id: 'TRK-AUTH', retransmission_authorized_at: null, retransmission_authorized_by: null });
        const ledger = await attempts(submissionId);
        expect(ledger[1]).toMatchObject({ attempt: 2, authorized_by: person });
        const history = await transitions(submissionId);
        const authorization = history.find((t: { actor_id: string | null }) => t.actor_id === person);
        expect(authorization).toMatchObject({ from_status: 'UNKNOWN', to_status: 'UNKNOWN' });
        expect(authorization.reason).toContain('Verificado en el portal de la DGII');
      }));

    it('refuses to authorize a resend of a document that is not uncertain', () =>
      db.asTenant(organizationId, async () => {
        const id = await invoice();
        script = [async () => ({ status: 'ACCEPTED', trackingId: 'TRK-D', messages: [] })];
        await service.process(id, organizationId);
        await expect(
          service.authorizeRetransmission(await submissionOf(id), organizationId, await actor(), 'Una razón suficientemente larga'),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.submission_not_uncertain' });
        expect(transmissions).toBe(1);
      }));

    it('records a handle found at the portal, and asks the authority about it before believing it', () =>
      db.asTenant(organizationId, async () => {
        const id = await invoice();
        script = [async () => unknown('einvoicing.do.cannot_reconcile_in_environment', true)];
        await service.process(id, organizationId);
        const submissionId = await submissionOf(id);
        await expect(
          service.recordAuthorityHandle(submissionId, organizationId, await actor(), 'not-a-guid', 'Encontrado en el portal de la DGII'),
        ).rejects.toMatchObject({ messageKey: 'einvoicing.submission_tracking_id_invalid' });

        statusScript = [async () => ({ status: 'ACCEPTED', messages: ['Aceptado'] })];
        const handle = 'abcdef01-2345-6789-abcd-ef0123456789';
        await service.recordAuthorityHandle(submissionId, organizationId, await actor(), handle, 'Encontrado en el portal de la DGII');
        expect(await row(id)).toMatchObject({ status: 'ACCEPTED', tracking_id: handle });
        expect(transmissions).toBe(1);
        expect((await attempts(submissionId)).map((a: { kind: string }) => a.kind)).toEqual(['TRANSMIT', 'STATUS']);
      }));
  });

  describe('the evidence cannot be rewritten', () => {
    it('a sealed payload cannot be replaced, and its digest is the database’s own', () =>
      db.asTenant(organizationId, async () => {
        const id = await invoice();
        script = [async () => ({ status: 'ACCEPTED', trackingId: 'TRK-S', messages: [] })];
        await service.process(id, organizationId);
        const stored = await row(id);
        expect(stored.payload_sha256).toMatch(/^[0-9a-f]{64}$/);
        await expect(db.admin.query(`UPDATE fiscal_submissions SET payload = '<otro/>' WHERE id = $1`, [stored.id])).rejects.toMatchObject({ code: '23514' });
        await db.admin.query(`UPDATE fiscal_submissions SET payload_sha256 = repeat('0', 64) WHERE id = $1`, [stored.id]);
        expect((await row(id)).payload_sha256).toBe(stored.payload_sha256);
      }));

    it('the transition history is append-only', () =>
      db.asTenant(organizationId, async () => {
        const id = await invoice();
        script = [async () => ({ status: 'ACCEPTED', trackingId: 'TRK-T', messages: [] })];
        await service.process(id, organizationId);
        const submissionId = await submissionOf(id);
        await expect(db.admin.query(`UPDATE fiscal_submission_transitions SET to_status = 'REJECTED' WHERE submission_id = $1`, [submissionId])).rejects.toBeDefined();
        await expect(db.admin.query(`DELETE FROM fiscal_submission_transitions WHERE submission_id = $1`, [submissionId])).rejects.toBeDefined();
        expect((await transitions(submissionId)).map((t: { to_status: string }) => t.to_status)).toEqual(['PENDING', 'ACCEPTED']);
      }));
  });

  afterAll(() => db?.close());
});
