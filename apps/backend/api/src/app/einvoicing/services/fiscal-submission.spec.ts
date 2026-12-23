import { DataSource } from 'typeorm';
import { ISSUER_IN_GOOD_STANDING, IssuerStanding, RegistrySource } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import { CounterpartsChangedEvent } from '../../contracts/taxpayer-registry/taxpayer-registry.events';
import { IssuerStandingListener } from '../issuer-standing.listener';
import {
  FiscalSubmissionService,
  MAX_STATUS_POLLS,
  backoffMinutes,
  contingencyRetryMinutes,
  foundAuthorityUnreachable,
  statusPollMinutes,
  statusPollingExhausted,
} from './fiscal-submission.service';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRegimeAdapter, FiscalTransmissionResult, RegimeNotConfigured } from '../regimes/fiscal-regime.types';
import { createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource, purgeFiscalRecords } from '../../common/database/testing/integration-db';
import { SelfIssuedPurchaseRegistry } from '../../contracts/fiscal-records/self-issued-purchase.contract';

/**
 * FAC-EINV-01 (audit 2026-11-07): seven regimes could build, seal and transmit, and no issued
 * invoice ever reached them. This drives the outbox against PostgreSQL with a regime adapter that
 * records what it is asked to do — the exchange with a real authority needs the taxpayer's own
 * certificate and contract, and is never simulated in the product.
 */
describe('backoffMinutes', () => {
  it('doubles from two minutes and stops at six hours', () => {
    expect([1, 2, 3, 4].map(backoffMinutes)).toEqual([2, 4, 8, 16]);
    expect(backoffMinutes(40)).toBe(360);
  });
});

describe('status queries (audit 2026-12-13, F-03; Estándares de Comportamiento, consultas de estado)', () => {
  it('wait longer after each query without a verdict, up to four hours', () => {
    expect([0, 1, 2, 3, 4].map(statusPollMinutes)).toEqual([2, 4, 8, 16, 32]);
    expect(statusPollMinutes(7)).toBe(240);
    expect(statusPollMinutes(500)).toBe(240);
  });

  it('stop after a maximum number of queries or 72 hours since the document was sent', () => {
    const now = Date.now();
    expect(statusPollingExhausted(MAX_STATUS_POLLS - 1, new Date(now), now)).toBe(false);
    expect(statusPollingExhausted(MAX_STATUS_POLLS, new Date(now), now)).toBe(true);
    expect(statusPollingExhausted(1, new Date(now - 72 * 3600_000), now)).toBe(true);
    expect(statusPollingExhausted(1, null, now)).toBe(false);
  });
});

describe('contingency (Decreto 587-24, arts. 40.1 and 43)', () => {
  it('waits longer each time the authority is unreachable, and never more than an hour', () => {
    expect([1, 2, 3, 4, 5].map(contingencyRetryMinutes)).toEqual([10, 20, 40, 60, 60]);
    expect(contingencyRetryMinutes(200)).toBe(60);
  });

  it('an unreachable authority stops the pass; an error on our side does not', () => {
    const since = new Date();
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: since, lastError: null })).toBe(true);
    // Surfaced after a day, still the authority's outage.
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.ERROR, contingencySince: since, lastError: null })).toBe(true);
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.ERROR, contingencySince: since, lastError: 'build' })).toBe(false);
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.ACCEPTED, contingencySince: since, lastError: null })).toBe(false);
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.ERROR, contingencySince: null, lastError: null })).toBe(false);
    expect(foundAuthorityUnreachable(null)).toBe(false);
    // H-02: an outcome unknown because the authority went silent stops the pass too; one unknown for
    // a reason of the document's own (nothing to ask in the environment) does not.
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.UNKNOWN, contingencySince: since, lastError: 'einvoicing.do.send_outcome_unknown' })).toBe(true);
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.UNKNOWN, contingencySince: since, lastError: 'einvoicing.do.lookup_failed' })).toBe(true);
    expect(foundAuthorityUnreachable({ status: FiscalSubmissionStatus.UNKNOWN, contingencySince: since, lastError: 'einvoicing.do.cannot_reconcile_in_environment' })).toBe(false);
  });
});

describeWithDb('FiscalSubmissionService, against PostgreSQL', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  let organizationId: string;
  let customerId: string;
  let next: () => Promise<FiscalTransmissionResult>;
  let calls: string[];
  let signedAt: string | null = null;
  let service: FiscalSubmissionService;
  let standing: IssuerStanding = ISSUER_IN_GOOD_STANDING;

  const adapter: FiscalRegimeAdapter = {
    countryCode: 'MX',
    regime: 'CFDI 4.0',
    build: async () => {
      calls.push('build');
      return { payload: '<cfdi/>', contentType: 'application/xml', documentKey: null };
    },
    loadCertificate: async () => {
      calls.push('certificate');
      return { privateKeyPem: 'k', certificatePem: 'c' };
    },
    seal: (document) => {
      calls.push('seal');
      return { ...document, payload: '<cfdi Sello="x"/>', ...(signedAt ? { signedAt } : {}) };
    },
    transmit: async () => {
      calls.push('transmit');
      return next();
    },
    checkStatus: async (handle) => {
      calls.push(`status:${handle}`);
      return next();
    },
  };
  const registry = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'MX' ? adapter : null) };

  const invoice = async () => {
    const id = await newId(ds);
    await ds.query(
      `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                             total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
       VALUES ($1, $2, $3, 'QA Cliente', '2026-11-08', '2026-11-08', 100, 16, 116, 116, 1, $4, 'Pending', $5, 'MXN')`,
      [id, organizationId, `QA-EINV-${id.slice(0, 8)}`, customerId, `A-${id.slice(0, 6)}`],
    );
    await ds.transaction((manager) =>
      service.registerPending({ id, organizationId, fiscalNumber: 'A-1' } as never, 'MX', manager),
    );
    return id;
  };
  const row = async (invoiceId: string) =>
    (await ds.query(`SELECT status, attempts, tracking_id, payload, messages, notice, next_attempt_at, contingency_since FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0];

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'einv-outbox');
    await ds.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
    [{ id: customerId }] = await ds.query(`INSERT INTO customers ("companyName", organization_id) VALUES ('QA Cliente', $1) RETURNING id`, [organizationId]);
    service = new FiscalSubmissionService(
      ds,
      registry as never,
      { t: (key: string) => key } as never,
      // The channel: this market's regime has no say of its own, so the tenant's saved endpoint is
      // what there is, and this suite's tenant has one.
      { isConfigured: async () => true } as never,
      new AuthorityConductService(ds),
      new SelfIssuedPurchaseRegistry(),
      { standingOf: async () => standing },
    );
  });

  beforeEach(() => {
    calls = [];
    signedAt = null;
  });

  afterAll(async () => {
    await purgeFiscalRecords(ds, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM invoices WHERE organization_id = $1`, [organizationId]],
    ]);
    await ds.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await dropTestOrganization(ds, organizationId);
  });

  it('builds, seals and transmits, stores what it sent, and records the verdict', async () => {
    const id = await invoice();
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-1', authorization: '<timbre/>', messages: ['Timbrado'] });
    const result = await service.process(id, organizationId);
    expect(calls).toEqual(['build', 'certificate', 'seal', 'transmit']);
    expect(result?.status).toBe(FiscalSubmissionStatus.ACCEPTED);
    expect(await row(id)).toMatchObject({ status: 'ACCEPTED', attempts: 1, tracking_id: 'UUID-1', payload: '<cfdi Sello="x"/>', messages: ['Timbrado'] });
  });

  it('registering twice is one obligation, and a decided document is never sent again', async () => {
    const id = await invoice();
    await ds.transaction((manager) => service.registerPending({ id, organizationId } as never, 'MX', manager));
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-2', messages: [] });
    await service.process(id, organizationId);
    calls = [];
    await service.process(id, organizationId);
    expect(calls).toEqual([]);
    expect(Number((await ds.query(`SELECT count(*) FROM fiscal_submissions WHERE invoice_id = $1`, [id]))[0].count)).toBe(1);
  });

  it('two workers racing for the same document: exactly one transmits', async () => {
    const id = await invoice();
    next = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { status: 'ACCEPTED', trackingId: 'UUID-3', messages: [] };
    };
    await Promise.all([service.process(id, organizationId), service.process(id, organizationId), service.process(id, organizationId)]);
    expect(calls.filter((call) => call === 'transmit')).toHaveLength(1);
  });

  it('without the tenant configuration it is NOT_CONFIGURED, not rejected, and waits', async () => {
    const id = await invoice();
    next = async () => ({ status: 'NOT_CONFIGURED', messages: ['La transmisión de MX no está configurada'] });
    await service.process(id, organizationId);
    const stored = await row(id);
    expect(stored.status).toBe('NOT_CONFIGURED');
    expect(new Date(stored.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    // Saving the settings makes it due again at once.
    expect(await service.requeueNotConfigured(organizationId, 'MX')).toBeGreaterThanOrEqual(1);
    expect((await row(id)).next_attempt_at).toBeNull();
  });

  it('a missing certificate is a settings problem: NOT_CONFIGURED with the reason', async () => {
    const id = await invoice();
    const original = adapter.loadCertificate;
    adapter.loadCertificate = async () => {
      throw new RegimeNotConfigured('CFDI 4.0', 'el CSD del emisor');
    };
    try {
      await service.process(id, organizationId);
    } finally {
      adapter.loadCertificate = original;
    }
    expect((await row(id)).status).toBe('NOT_CONFIGURED');
    expect(calls).not.toContain('transmit');
  });

  describe('a company its authority has suspended (ADR-0034)', () => {
    const source = { authority: 'DGII', versionId: 7, publishedOn: '2026-12-19', publication: 'QA' } as RegistrySource;
    const inEnvironment = (environment: 'CERTIFICATION' | 'PRODUCTION') =>
      ds.query(
        `INSERT INTO fiscal_regime_settings (organization_id, country_code, environment) VALUES ($1, 'MX', $2)
         ON CONFLICT (organization_id, country_code) DO UPDATE SET environment = EXCLUDED.environment`,
        [organizationId, environment],
      );
    beforeEach(() => {
      standing = { stopped: true, status: 'SUSPENDED', source, overriddenUntil: null };
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-S', messages: [] });
    });
    afterEach(async () => {
      standing = ISSUER_IN_GOOD_STANDING;
      await ds.query(`DELETE FROM fiscal_regime_settings WHERE organization_id = $1`, [organizationId]);
    });

    it('signs what it issued and does not send it, says why, and sends it when it may', async () => {
      await inEnvironment('PRODUCTION');
      const id = await invoice();
      await service.process(id, organizationId);
      expect(calls).toEqual(['build', 'certificate', 'seal']);
      expect(await row(id)).toMatchObject({ status: 'NOT_CONFIGURED', payload: '<cfdi Sello="x"/>', notice: { messageKey: 'einvoicing.issuer_not_active', params: { authority: 'DGII', date: '2026-12-19' } } });

      standing = { ...standing, stopped: false };
      await new IssuerStandingListener(ds, service).onAnsweredFor({ organizationId, countryCode: 'MX' });
      expect((await row(id)).next_attempt_at).toBeNull();
      await service.process(id, organizationId);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED' });
    });

    it('does not stop its tests: a document of the certification environment has no effect for anybody', async () => {
      await inEnvironment('CERTIFICATION');
      const id = await invoice();
      await service.process(id, organizationId);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED' });
    });

    it('sends at once when the authority reinstates it, and not when it is a customer that is', async () => {
      const requeued = jest.spyOn(service, 'requeueNotConfigured').mockResolvedValue(0);
      const listener = new IssuerStandingListener(ds, service);
      const change = { organizationId, countryCode: 'MX', subjectType: 'ORGANIZATION', changes: [{ to: 'ACTIVE' }] } as unknown as CounterpartsChangedEvent;
      await listener.onReinstated({ ...change, subjectType: 'CUSTOMER' });
      await listener.onReinstated({ ...change, changes: [{ ...change.changes[0], to: 'DEREGISTERED' }] });
      expect(requeued).not.toHaveBeenCalled();
      await listener.onReinstated(change);
      expect(requeued).toHaveBeenCalledWith(organizationId, 'MX');
      requeued.mockRestore();
    });
  });

  it('a lost answer is SENT and asked about, never resent', async () => {
    const id = await invoice();
    next = async () => ({ status: 'PENDING', trackingId: 'TRACK-9', messages: ['timeout'] });
    await service.process(id, organizationId);
    expect((await row(id)).status).toBe('SENT');

    // Due now: the poll asks by the tracking handle and records the verdict.
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    const [{ id: submissionId }] = await ds.query(`SELECT id FROM fiscal_submissions WHERE invoice_id = $1`, [id]);
    calls = [];
    next = async () => ({ status: 'REJECTED', messages: ['RFC del receptor inválido'] });
    await service.poll(submissionId, organizationId);
    expect(calls).toEqual(['status:TRACK-9']);
    expect((await row(id)).status).toBe('REJECTED');
    await expect(service.retryNow(submissionId, organizationId)).rejects.toMatchObject({ messageKey: 'einvoicing.submission_already_decided' });
  });

  it('a failure on our side is ERROR with backoff, and is retried', async () => {
    const id = await invoice();
    const original = adapter.build;
    adapter.build = async () => {
      calls.push('build');
      throw new Error('falta la clave del producto SAT');
    };
    try {
      await service.process(id, organizationId);
    } finally {
      adapter.build = original;
    }
    const stored = await row(id);
    expect(stored.status).toBe('ERROR');
    expect(new Date(stored.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
    expect((await service.findDue(organizationId)).some((due) => due.invoiceId === id)).toBe(false);
  });

  it('an unreachable authority keeps the document owed, records since when, and retries it later', async () => {
    const id = await invoice();
    next = async () => ({ status: 'CONTINGENCY', messages: ['DGII no disponible'] });
    const first = await service.process(id, organizationId);
    const stored = await row(id);
    expect(stored.status).toBe('CONTINGENCY');
    expect(stored.contingency_since).not.toBeNull();
    expect(foundAuthorityUnreachable(first)).toBe(true);
    const wait = new Date(stored.next_attempt_at).getTime() - Date.now();
    expect(wait).toBeGreaterThan(9 * 60_000);
    expect(wait).toBeLessThanOrEqual(10 * 60_000 + 1_000);

    // A second outage keeps the first moment: that is when the document was issued offline.
    const since = new Date(stored.contingency_since).toISOString();
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    await service.process(id, organizationId);
    expect(new Date((await row(id)).contingency_since).toISOString()).toBe(since);

    // Back up: accepted, and the fact it was issued in contingency is kept.
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-C', messages: [] });
    await service.process(id, organizationId);
    expect(await row(id)).toMatchObject({ status: 'ACCEPTED' });
    expect(new Date((await row(id)).contingency_since).toISOString()).toBe(since);
  });

  it('keeps the signing time the sealed document states, stored with it before it is sent', async () => {
    const id = await invoice();
    signedAt = '08-11-2026 10:15:42';
    let storedWhenSent: { signature_time: string | null; payload: string | null } | undefined;
    next = async () => {
      [storedWhenSent] = await ds.query(`SELECT signature_time, payload FROM fiscal_submissions WHERE invoice_id = $1`, [id]);
      return { status: 'ACCEPTED', trackingId: 'UUID-S', messages: [] };
    };
    await service.process(id, organizationId);
    // What is printed as «Fecha de Firma Digital» and put in the QR exists before the exchange.
    expect(storedWhenSent).toEqual({ signature_time: '08-11-2026 10:15:42', payload: '<cfdi Sello="x"/>' });
  });

  it('an outage that has lasted a day is surfaced as an error, and still retried', async () => {
    const id = await invoice();
    next = async () => ({ status: 'CONTINGENCY', messages: ['DGII no disponible'] });
    await service.process(id, organizationId);
    await ds.query(
      `UPDATE fiscal_submissions SET next_attempt_at = NULL, contingency_since = now() - interval '25 hours' WHERE invoice_id = $1`,
      [id],
    );
    const after = await service.process(id, organizationId);
    const stored = await row(id);
    expect(stored.status).toBe('ERROR');
    expect(stored.next_attempt_at).not.toBeNull();
    expect(foundAuthorityUnreachable(after)).toBe(true);

    // Back up: the document owed since then is received, and nothing issued after it waits on it.
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-D', messages: [] });
    expect((await service.process(id, organizationId))?.status).toBe(FiscalSubmissionStatus.ACCEPTED);
  });

  // ── audit 2026-12-13 ──────────────────────────────────────────────────────────────────────────

  const submissionOf = async (invoiceId: string): Promise<string> =>
    (await ds.query(`SELECT id FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0].id;
  const setEnvironment = (environment: string) =>
    ds.query(
      `INSERT INTO fiscal_regime_settings (organization_id, country_code, environment) VALUES ($1, 'MX', $2)
       ON CONFLICT (organization_id, country_code) DO UPDATE SET environment = $2`,
      [organizationId, environment],
    );
  const settings = async () =>
    (await ds.query(`SELECT * FROM fiscal_regime_settings WHERE organization_id = $1 AND country_code = 'MX'`, [organizationId]))[0];

  it('F-10: a retry sends the document as it was first sealed, where the regime can restore it', async () => {
    const id = await invoice();
    adapter.restoreSealed = (stored) => {
      calls.push('restore');
      return { payload: stored.payload, contentType: 'application/xml', documentKey: stored.documentKey, signedAt: stored.signedAt };
    };
    try {
      signedAt = '08-11-2026 10:15:42';
      next = async () => ({ status: 'CONTINGENCY', messages: ['caída'] });
      await service.process(id, organizationId);
      expect(calls).toEqual(['build', 'certificate', 'seal', 'transmit']);
      // The outbox records that it sealed the document, in the same update as the document.
      expect((await ds.query(`SELECT sealed_at FROM fiscal_submissions WHERE invoice_id = $1`, [id]))[0].sealed_at).toBeInstanceOf(Date);

      // The retry: nothing is built or signed again, and the signing time printed stays.
      calls = [];
      signedAt = '09-11-2026 08:00:00';
      await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-R', messages: [] });
      await service.process(id, organizationId);
      expect(calls).toEqual(['restore', 'transmit']);
      expect((await ds.query(`SELECT signature_time FROM fiscal_submissions WHERE invoice_id = $1`, [id]))[0].signature_time).toBe(
        '08-11-2026 10:15:42',
      );
    } finally {
      delete adapter.restoreSealed;
    }
  });

  it('P-04: a till seals on its own and hands the claim back; the exchange that follows sends that very seal', async () => {
    const id = await invoice();
    adapter.restoreSealed = (stored) => {
      calls.push('restore');
      return { payload: stored.payload, contentType: 'application/xml', documentKey: stored.documentKey, signedAt: stored.signedAt };
    };
    try {
      signedAt = '14-12-2026 09:00:00';
      const sealedOnly = await service.process(id, organizationId, { sealOnly: true });
      expect(calls).toEqual(['build', 'certificate', 'seal']);
      const afterSeal = await row(id);
      expect(afterSeal.status).toBe('PENDING');
      expect(afterSeal.payload).toBeTruthy();
      // The claim is handed back at once: the exchange need not wait out the lease.
      expect(afterSeal.next_attempt_at).toBeNull();
      expect(sealedOnly?.payload).toBe(afterSeal.payload);
      const opened = await ds.query(`SELECT count(*)::int AS n FROM fiscal_submission_attempts WHERE submission_id = (SELECT id FROM fiscal_submissions WHERE invoice_id = $1)`, [id]);
      expect(opened[0].n).toBe(0);

      calls = [];
      signedAt = '14-12-2026 09:05:00';
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-P04', messages: [] });
      await service.process(id, organizationId);
      expect(calls).toEqual(['restore', 'transmit']);
      const done = await row(id);
      expect(done.status).toBe('ACCEPTED');
      expect(done.payload).toBe(afterSeal.payload);
      const evidence = await ds.query(
        `SELECT evidence->>'priorDelivery' AS prior FROM fiscal_submission_attempts WHERE submission_id = (SELECT id FROM fiscal_submissions WHERE invoice_id = $1) AND kind = 'TRANSMIT'`,
        [id],
      );
      // The sealing run sent nothing, and the ledger says so: the exchange is not a resend.
      expect(evidence).toEqual([{ prior: 'NONE' }]);
    } finally {
      delete adapter.restoreSealed;
    }
  });

  it('P-04: a regime that cannot restore its seal ignores sealOnly, so what is sent is what was printed', async () => {
    const id = await invoice();
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-P04b', messages: [] });
    await service.process(id, organizationId, { sealOnly: true });
    expect(calls).toEqual(['build', 'certificate', 'seal', 'transmit']);
    expect((await row(id)).status).toBe('ACCEPTED');
  });

  it('F-10: a regime that cannot restore its seal seals each attempt', async () => {
    const id = await invoice();
    next = async () => ({ status: 'CONTINGENCY', messages: ['caída'] });
    await service.process(id, organizationId);
    calls = [];
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    await service.process(id, organizationId);
    expect(calls).toEqual(['build', 'certificate', 'seal', 'transmit']);

    // Back up: received, so nothing issued after it waits on it (R-09).
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-F10b', messages: [] });
    expect((await service.process(id, organizationId))?.status).toBe(FiscalSubmissionStatus.ACCEPTED);
  });

  it('F-10: a stored payload is a sealed one by construction', async () => {
    const id = await invoice();
    await expect(
      ds.query(`UPDATE fiscal_submissions SET payload = '<ECF/>', sealed_at = NULL WHERE invoice_id = $1`, [id]),
    ).rejects.toThrow(/CHK_fiscal_submissions_sealed/);
  });

  it('F-01: a document is pinned to the environment it was first sent to, and never sent to another', async () => {
    await setEnvironment('TEST');
    try {
      const id = await invoice();
      next = async () => ({ status: 'CONTINGENCY', messages: ['caída'] });
      await service.process(id, organizationId);
      expect((await ds.query(`SELECT environment FROM fiscal_submissions WHERE invoice_id = $1`, [id]))[0].environment).toBe('TEST');

      await setEnvironment('PRODUCTION');
      await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE invoice_id = $1`, [id]);
      calls = [];
      const after = await service.process(id, organizationId);
      expect(calls).toEqual([]);
      expect(after?.status).toBe(FiscalSubmissionStatus.ERROR);
      expect(after?.lastError).toBe('einvoicing.submission_environment_changed');
      expect(after?.reviewRequiredAt).toBeInstanceOf(Date);
      // Left for a person: not due, not claimable.
      expect((await service.findDue(organizationId)).some((due) => due.invoiceId === id)).toBe(false);
      expect((await service.findNeedingReview(organizationId)).some((row) => row.invoiceId === id)).toBe(true);
    } finally {
      await setEnvironment('CERTIFICATION');
    }
  });

  it('F-02: refused credentials suspend the exchange for the company until it is resumed', async () => {
    const first = await invoice();
    const second = await invoice();
    next = async () => ({ status: 'NOT_CONFIGURED', messages: ['Certificado no delegado para el RNC'], credentialsRefused: true });
    await service.process(first, organizationId);
    const suspended = await settings();
    expect(suspended.authority_suspended_at).not.toBeNull();
    expect(suspended.authority_suspended_environment).toBe('CERTIFICATION');
    expect(suspended.authority_suspension_reason).toBe('Certificado no delegado para el RNC');
    expect(await service.authoritySuspension(organizationId, 'MX')).toMatchObject({ environment: 'CERTIFICATION' });

    // The next document is sealed — the comprobante exists, with its QR, for the customer (audit
    // 2026-12-13, T-01) — but never transmitted: the authority would refuse the same credentials.
    calls = [];
    const after = await service.process(second, organizationId);
    expect(calls).not.toContain('transmit');
    expect(calls).toContain('seal');
    expect(after?.payload).toBeTruthy();
    expect(after?.status).toBe(FiscalSubmissionStatus.NOT_CONFIGURED);
    expect(after?.lastError).toBe('einvoicing.authority_exchange_suspended');

    // A person fixed it and resumes: the suspension is lifted and what waited is due now.
    expect(await service.resumeAuthority(organizationId, 'MX')).toBeGreaterThanOrEqual(2);
    expect(await service.authoritySuspension(organizationId, 'MX')).toBeNull();
    expect((await row(second)).next_attempt_at).toBeNull();
    next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-F02', messages: [] });
    await service.process(second, organizationId);
    expect((await row(second)).status).toBe('ACCEPTED');
  });

  it('F-02: a suspension belongs to its environment, and moving to another lifts it', async () => {
    const id = await invoice();
    next = async () => ({ status: 'NOT_CONFIGURED', messages: ['RNC no autorizado'], credentialsRefused: true });
    await service.process(id, organizationId);
    expect(await service.authoritySuspension(organizationId, 'MX')).not.toBeNull();
    await setEnvironment('TEST');
    try {
      expect(await service.authoritySuspension(organizationId, 'MX')).toBeNull();
      expect((await settings()).authority_suspended_at).toBeNull();
    } finally {
      await setEnvironment('CERTIFICATION');
    }
  });

  it('F-03: status queries back off, and stop for review once the budget is spent', async () => {
    const id = await invoice();
    next = async () => ({ status: 'PENDING', trackingId: 'TRACK-F03', messages: [] });
    await service.process(id, organizationId);
    const sent = await row(id);
    expect(sent.status).toBe('SENT');
    const firstWait = new Date(sent.next_attempt_at).getTime() - Date.now();
    expect(firstWait).toBeLessThanOrEqual(2 * 60_000 + 1_000);

    const submissionId = await submissionOf(id);
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL WHERE id = $1`, [submissionId]);
    await service.poll(submissionId, organizationId);
    const secondWait = new Date((await row(id)).next_attempt_at).getTime() - Date.now();
    expect(secondWait).toBeGreaterThan(3 * 60_000);

    // The last query of the budget: no verdict, so it is left for a person and asked no more.
    await ds.query(`UPDATE fiscal_submissions SET next_attempt_at = NULL, status_polls = $2 WHERE id = $1`, [submissionId, MAX_STATUS_POLLS - 1]);
    const exhausted = await service.poll(submissionId, organizationId);
    expect(exhausted?.status).toBe(FiscalSubmissionStatus.SENT);
    expect(exhausted?.reviewRequiredAt).toBeInstanceOf(Date);
    expect(exhausted?.nextAttemptAt).toBeNull();
    expect((await service.findDue(organizationId)).some((due) => due.id === submissionId)).toBe(false);
    calls = [];
    expect(await service.poll(submissionId, organizationId)).toBeNull();
    expect(calls).toEqual([]);

    // A person asks again: the budget starts over.
    next = async () => ({ status: 'ACCEPTED', trackingId: 'TRACK-F03', messages: [] });
    const retried = await service.retryNow(submissionId, organizationId);
    expect(retried.status).toBe(FiscalSubmissionStatus.ACCEPTED);
    const [after] = await ds.query(`SELECT status_polls, review_required_at FROM fiscal_submissions WHERE id = $1`, [submissionId]);
    expect(after).toEqual({ status_polls: 1, review_required_at: null });
  });

  it('F-03: failures on our side stop for review once the retries are spent', async () => {
    const id = await invoice();
    const original = adapter.build;
    adapter.build = async () => {
      throw new Error('falla persistente');
    };
    try {
      await ds.query(`UPDATE fiscal_submissions SET attempts = 11 WHERE invoice_id = $1`, [id]);
      const after = await service.process(id, organizationId);
      expect(after?.status).toBe(FiscalSubmissionStatus.ERROR);
      expect(after?.reviewRequiredAt).toBeInstanceOf(Date);
    } finally {
      adapter.build = original;
    }
  });

  // QA-03: a note went to the authority while the document it modifies had been rejected. A note
  // cites a document the authority must hold: it waits for that document's acceptance, and is held
  // for a person if the authority rejected it.
  describe('a note follows the document it modifies (QA-03)', () => {
    const noteOn = async (originalId: string) => {
      const id = await newId(ds);
      await ds.query(
        `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                               total_in_base_currency, version, customer_id, status, fiscal_number, currency_code, type, original_invoice_id)
         VALUES ($1, $2, $3, 'QA Cliente', '2026-11-09', '2026-11-09', 10, 1.6, 11.6, 11.6, 1, $4, 'Pending', $5, 'MXN', 'CREDIT_NOTE', $6)`,
        [id, organizationId, `QA-NC-${id.slice(0, 8)}`, customerId, `NC-${id.slice(0, 6)}`, originalId],
      );
      await ds.transaction((manager) => service.registerPending({ id, organizationId, fiscalNumber: 'NC-1' } as never, 'MX', manager));
      return id;
    };
    const review = async (invoiceId: string) =>
      (await ds.query(`SELECT last_error, review_required_at FROM fiscal_submissions WHERE invoice_id = $1`, [invoiceId]))[0];

    it('waits, sealed, while the authority has not accepted the original, and goes as soon as it does', async () => {
      const original = await invoice();
      const note = await noteOn(original);

      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-NOTE-EARLY', messages: [] });
      await service.process(note, organizationId);
      expect(calls).toEqual(['build', 'certificate', 'seal']);
      const waiting = await row(note);
      expect(waiting.status).toBe('PENDING');
      expect(waiting.payload).toBe('<cfdi Sello="x"/>');
      expect(new Date(waiting.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
      expect((await review(note)).last_error).toBe('einvoicing.note_awaits_modified_document');
      // Why it waits is this application's notice, with the document it waits for; the authority,
      // which has not seen the note, said nothing (QA-25).
      expect(waiting.messages).toEqual([]);
      expect(waiting.notice).toMatchObject({ messageKey: 'einvoicing.note_awaits_modified_document', occurrences: 1 });

      // The original's verdict makes the note due at once.
      calls = [];
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-ORIGINAL', messages: [] });
      await service.process(original, organizationId);
      expect((await row(note)).next_attempt_at).toBeNull();

      calls = [];
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-NOTE', messages: [] });
      await service.process(note, organizationId);
      // This adapter cannot restore a stored seal, so it seals again before sending.
      expect(calls).toContain('transmit');
      expect(await row(note)).toMatchObject({ status: 'ACCEPTED', tracking_id: 'UUID-NOTE' });
    });

    it('is never sent on a document the authority rejected: a person is asked to look', async () => {
      const original = await invoice();
      next = async () => ({ status: 'REJECTED', trackingId: 'UUID-REJ', messages: ['Rechazado'] });
      await service.process(original, organizationId);
      const note = await noteOn(original);

      calls = [];
      await service.process(note, organizationId);
      expect(calls).not.toContain('transmit');
      expect((await row(note)).status).toBe('ERROR');
      const held = await review(note);
      expect(held.last_error).toBe('einvoicing.note_modifies_rejected_document');
      expect(held.review_required_at).not.toBeNull();
    });

    it('a note on a document with no electronic submission waits for nothing', async () => {
      const id = await newId(ds);
      await ds.query(
        `INSERT INTO invoices (id, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                               total_in_base_currency, version, customer_id, status, fiscal_number, currency_code)
         VALUES ($1, $2, $3, 'QA Cliente', '2026-11-08', '2026-11-08', 100, 16, 116, 116, 1, $4, 'Pending', $5, 'MXN')`,
        [id, organizationId, `QA-PAPEL-${id.slice(0, 8)}`, customerId, `P-${id.slice(0, 6)}`],
      );
      const note = await noteOn(id);
      next = async () => ({ status: 'ACCEPTED', trackingId: 'UUID-NOTE-PAPER', messages: [] });
      await service.process(note, organizationId);
      expect(calls).toContain('transmit');
      expect((await row(note)).status).toBe('ACCEPTED');
    });
  });
});
