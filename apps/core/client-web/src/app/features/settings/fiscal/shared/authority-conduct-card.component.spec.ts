import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthorityConductCardComponent } from './authority-conduct-card.component';
import { AuthorityEnvironment, AuthorityStatus, AuthoritySuspension, SubmissionForReview } from '../../data/fiscal-settings.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { StepUpSubject, authorization } from '../../../../core/services/step-up-actions';
import { StepUpService } from '../../../../core/services/step-up.service';
import { CountryService } from '../../../../core/services/country.service';
import { signal } from '@angular/core';
import { AuthService } from '../../../../core/services/auth';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { environment } from '../../../../../environments/environment';
import { TranslateService } from '@ngx-translate/core';
import { AuthorityMessageView, LocaleStore } from '@virtex/shared/ui-i18n';

/**
 * The company's dealings with its authority (audit 2026-12-13): the environment, chosen through
 * its own re-authenticated route and confirmed first; a suspended exchange, with the authority's
 * words and a way to resume; the documents a person has to review.
 */
describe('AuthorityConductCardComponent', () => {
  let fixture: ComponentFixture<AuthorityConductCardComponent>;
  let httpMock: HttpTestingController;
  let confirmed = true;
  let held: string[] = [];
  const regime = `${environment.apiUrl}/einvoicing/regime`;
  const prompts: Array<string | null> = [];
  const dialog = { confirm: jest.fn(async () => confirmed), prompt: jest.fn(async () => prompts.shift() ?? null) };
  // The re-authentication itself is the step-up service's; here it passes and runs the action.
  const stepUp = { requireStepUp: jest.fn((_subject: StepUpSubject, _ref: unknown, action: () => unknown) => action()) };
  const countries = { currentCountry: signal({ fiscalAuthority: 'DGII' }) };

  /** An authority that answers, with nothing waiting for it. */
  const working: AuthorityStatus = {
    authority: 'DGII',
    exchange: { unreachableSince: null, unreachableAt: null, recoveredAt: null, announcedAvailable: true },
    documents: { waiting: 0, owedFromOutage: 0, oldestOwedSince: null, termHours: 72, deadline: null, overdue: false, awaitingVerdict: 0, needsReview: 0, oldest: [] },
    declarations: { waiting: 0, oldestWaitingSince: null },
  };
  let status = working;

  const create = (
    view: AuthorityEnvironment,
    suspension: AuthoritySuspension | null = null,
    review: SubmissionForReview[] = [],
    permissions: string[] = ['taxes:edit', 'invoices:edit'],
    context: { fiscalAuthority: string | null } | null = null,
  ) => {
    held = permissions;
    fixture = TestBed.createComponent(AuthorityConductCardComponent);
    fixture.componentRef.setInput('context', context);
    fixture.detectChanges();
    httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne(`${regime}/environment`).flush(view);
    httpMock.expectOne(`${regime}/authority/suspension`).flush({ suspension });
    httpMock.expectOne(`${regime}/authority/status`).flush(status);
    httpMock.expectOne(`${regime}/submissions/review`).flush(review);
    fixture.detectChanges();
  };
  const reload = () => {
    httpMock.expectOne(`${regime}/environment`).flush({ environment: 'PRODUCTION', offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'] });
    httpMock.expectOne(`${regime}/authority/suspension`).flush({ suspension: null });
    httpMock.expectOne(`${regime}/authority/status`).flush(status);
    httpMock.expectOne(`${regime}/submissions/review`).flush([]);
  };
  const dominican: AuthorityEnvironment = { environment: 'TEST', offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'] };

  beforeEach(async () => {
    confirmed = true;
    status = working;
    dialog.confirm.mockClear();
    dialog.prompt.mockClear();
    stepUp.requireStepUp.mockClear();
    prompts.length = 0;
    await TestBed.configureTestingModule({
      imports: [AuthorityConductCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useFactory: () => authServiceMock({ user: { id: 'u1' }, permissions: held }) },
        { provide: DialogService, useValue: dialog },
        { provide: StepUpService, useValue: stepUp },
        { provide: CountryService, useValue: countries },
      ],
    }).compileComponents();
  });

  afterEach(() => httpMock.verify());

  it('offers every environment of the market, pre-certification included', () => {
    create(dominican);
    const options = [...fixture.nativeElement.querySelectorAll('input[type="radio"]')] as HTMLInputElement[];
    expect(options.map((o) => o.value)).toEqual(['TEST', 'CERTIFICATION', 'PRODUCTION']);
    expect(options.find((o) => o.checked)?.value).toBe('TEST');
  });

  it('says what the environment the company is in cannot do (A-04)', () => {
    create({
      environment: 'CERTIFICATION',
      offered: dominican.offered,
      limitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] },
    });
    const note = fixture.nativeElement.querySelector('[data-testid="authority-note"]') as HTMLElement;
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toContain('einvoicing.do.certification_no_directory');
  });

  it('shows no limitation of another environment', () => {
    create({ ...dominican, limitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] } });
    expect(fixture.nativeElement.querySelector('[data-testid="authority-note"]')).toBeNull();
  });

  it('moves to production only once confirmed, through its own route', async () => {
    create(dominican);
    await fixture.componentInstance.choose('PRODUCTION');
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'settings.fiscal.authority.to_production', variant: 'warning' }));
    const saved = httpMock.expectOne((r) => r.url === `${regime}/environment` && r.method === 'PUT');
    expect(saved.request.body).toEqual({ environment: 'PRODUCTION' });
    saved.flush({ environment: 'PRODUCTION', offered: dominican.offered });
    reload();
    expect(fixture.componentInstance.environment()).toBe('PRODUCTION');
  });

  it('changes nothing when the change is not confirmed', async () => {
    create(dominican);
    confirmed = false;
    await fixture.componentInstance.choose('PRODUCTION');
    httpMock.expectNone((r) => r.method === 'PUT');
  });

  it("shows a suspended exchange with the authority's words, and resumes it", async () => {
    create(
      { environment: 'PRODUCTION', offered: dominican.offered },
      { since: '2026-12-13T10:00:00Z', environment: 'PRODUCTION', certificateId: 'c-1', reason: 'El RNC no está delegado.' },
    );
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('El RNC no está delegado.');
    await fixture.componentInstance.resume();
    httpMock.expectOne((r) => r.url === `${regime}/authority/resume` && r.method === 'POST').flush({ requeued: 3 });
    reload();
  });

  describe('the state of the exchange (QA-18)', () => {
    const production: AuthorityEnvironment = { environment: 'PRODUCTION', offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'] };
    const waiting = {
      submissionId: 's-1', fiscalNumber: 'E320000000007', documentType: 'E32', invoiceId: null, posSaleId: 'ps-1', posSaleReturnId: null,
      vendorBillId: null, issuedAt: '2026-12-20T10:00:00Z', owedSince: '2026-12-20T10:00:00Z', nextAttemptAt: '2026-12-20T11:00:00Z',
    };
    const text = () => (fixture.nativeElement as HTMLElement).querySelector('.authority-status')?.textContent?.replace(/\s+/g, ' ') ?? '';

    it('says the authority answers, and warns of nothing', () => {
      create(production);
      expect(text()).toContain('settings.fiscal.authority.exchange_up');
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    });

    it('during an outage says since when, what waits, and that the term has not started', () => {
      status = {
        ...working,
        exchange: { ...working.exchange, unreachableSince: '2026-12-20T09:58:00Z', unreachableAt: '2026-12-20T10:58:00Z' },
        documents: { ...working.documents, waiting: 12, owedFromOutage: 12, oldestOwedSince: '2026-12-20T10:00:00Z', oldest: [waiting] },
        declarations: { waiting: 1, oldestWaitingSince: '2026-12-20T10:00:00Z' },
      };
      create(production);
      expect(text()).toContain('settings.fiscal.authority.exchange_down');
      expect(fixture.nativeElement.querySelector('.authority-status [role="alert"]').textContent).toContain('settings.fiscal.authority.outage');
      expect(text()).toContain('settings.fiscal.authority.owed_term');
      expect(text()).not.toContain('settings.fiscal.authority.owed_until');
      expect(text()).toContain('settings.fiscal.authority.waiting12');
      expect(text()).toContain('settings.fiscal.authority.declarations_waiting1');
      // Ten at most are named, and it says they are the oldest.
      expect(text()).toContain('settings.fiscal.authority.waiting_oldest');
      expect(text()).toContain('settings.fiscal.authority.kind_pos_saleE320000000007');
      // No next attempt is promised while nobody answers.
      expect(text()).not.toContain('settings.fiscal.authority.next_attempt');
    });

    it.each([
      [false, 'settings.fiscal.authority.owed_until', 'settings.fiscal.authority.owed_overdue'],
      [true, 'settings.fiscal.authority.owed_overdue', 'settings.fiscal.authority.owed_until'],
    ])('once it answers again says until when they may be sent (past the term: %s)', (overdue, said, unsaid) => {
      status = {
        ...working,
        exchange: { ...working.exchange, recoveredAt: '2026-12-20T12:00:00Z' },
        documents: { ...working.documents, waiting: 1, owedFromOutage: 1, deadline: '2026-12-23T12:00:00Z', overdue, oldest: [waiting] },
      };
      create(production);
      expect(text()).toContain('settings.fiscal.authority.exchange_up');
      expect(text()).toContain(said);
      expect(text()).not.toContain(unsaid);
      expect(text()).toContain('settings.fiscal.authority.waiting_list');
      expect(text()).toContain('settings.fiscal.authority.next_attempt');
    });

    it('believes the authority when it says its service is down', () => {
      status = { ...working, exchange: { ...working.exchange, announcedAvailable: false } };
      create(production);
      expect(text()).toContain('settings.fiscal.authority.exchange_down');
      expect(text()).toContain('settings.fiscal.authority.announced_down');
    });

    it('is read again when asked, and the rest of the card stands when it cannot be', () => {
      create(production);
      const again = [...fixture.nativeElement.querySelectorAll('.authority-status button')].find((b) => b.textContent.includes('common.refresh'));
      again.click();
      httpMock.expectOne(`${regime}/authority/status`).flush('', { status: 500, statusText: 'Error' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.authority-status')).toBeNull();
      expect(fixture.nativeElement.querySelector('.authority-environments')).not.toBeNull();
    });
  });

  it('lists the documents to review and retries one', () => {
    const row = {
      id: 's-1', invoiceId: 'i-1', posSaleId: null, posSaleReturnId: null, fiscalNumber: 'E310000000001', documentType: 'E31',
      status: 'SENT', environment: 'PRODUCTION', lastError: 'einvoicing.submission_verdict_overdue', messages: ['Sin veredicto'],
      statusPolls: 20, reviewRequiredAt: '2026-12-13T10:00:00Z', sentAt: '2026-12-10T10:00:00Z',
    } as SubmissionForReview;
    create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [row]);
    expect(fixture.nativeElement.textContent).toContain('E310000000001');
    fixture.componentInstance.retry(row);
    httpMock.expectOne((r) => r.url === `${regime}/submissions/s-1/retry` && r.method === 'POST').flush({});
    reload();
  });

  it('names a purchase the company documented itself for what it is, not as an invoice (QA-01)', () => {
    const row = {
      id: 's-7', invoiceId: null, posSaleId: null, posSaleReturnId: null, vendorBillId: 'vb-1', fiscalNumber: 'E410000000001', documentType: 'E41',
      status: 'SENT', environment: 'PRODUCTION', lastError: 'einvoicing.submission_verdict_overdue', messages: [],
      statusPolls: 20, reviewRequiredAt: '2026-12-13T10:00:00Z', sentAt: '2026-12-10T10:00:00Z',
    } as SubmissionForReview;
    create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [row]);
    expect(fixture.nativeElement.textContent).toContain('settings.fiscal.authority.kind_purchase');
    expect(fixture.nativeElement.textContent).not.toContain('settings.fiscal.authority.kind_invoice');
  });

  describe('a till sale of unknown fate (H-02, POS)', () => {
    const unknownSale = {
      id: 's-9', invoiceId: null, posSaleId: 'ps-1', posSaleReturnId: null, fiscalNumber: 'E320000000042', documentType: 'E32',
      status: 'UNKNOWN', environment: 'PRODUCTION', lastError: 'einvoicing.do.send_outcome_unknown', messages: [],
      statusPolls: 0, reviewRequiredAt: '2026-12-14T10:00:00Z', sentAt: '2026-12-14T09:00:00Z',
    } as SubmissionForReview;

    it('says it is a POS sale of unknown fate, and offers to ask again rather than to resend', () => {
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale]);
      const text = fixture.nativeElement.textContent as string;
      expect(text).toContain('settings.fiscal.authority.kind_pos_sale');
      expect(text).toContain('settings.fiscal.authority.status_unknown');
      expect(text).toContain('invoices.detail.reconcile.ask_again');
      expect(text).toContain('invoices.detail.reconcile.record_handle');
      expect(text).toContain('invoices.detail.reconcile.authorize');
    });

    it('records the Track ID found at the portal, with a reason, behind a fresh re-authentication', async () => {
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale]);
      prompts.push(' TRACK-123 ', 'Consultado en el portal de la DGII hoy');
      await fixture.componentInstance.recordAuthorityHandle(unknownSale);
      expect(stepUp.requireStepUp).toHaveBeenCalledWith(
        authorization('record_authority_handle', { document: unknownSale.fiscalNumber, tracking: 'TRACK-123' }), expect.anything(), expect.any(Function));
      const sent = httpMock.expectOne((r) => r.url === `${regime}/submissions/s-9/authority-handle` && r.method === 'POST');
      expect(sent.request.body).toEqual({ trackingId: 'TRACK-123', reason: 'Consultado en el portal de la DGII hoy' });
      sent.flush({});
      reload();
    });

    it('authorizes resending only with a reason, and sends nothing when it is cancelled', async () => {
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale]);
      prompts.push(null);
      await fixture.componentInstance.authorizeRetransmission(unknownSale);
      httpMock.expectNone((r) => r.method === 'POST');
      expect(stepUp.requireStepUp).not.toHaveBeenCalled();

      prompts.push('No consta en el portal de la DGII');
      await fixture.componentInstance.authorizeRetransmission(unknownSale);
      const sent = httpMock.expectOne((r) => r.url === `${regime}/submissions/s-9/authorize-retransmission` && r.method === 'POST');
      expect(sent.request.body).toEqual({ reason: 'No consta en el portal de la DGII' });
      sent.flush({});
      reload();
    });

    it('a document that is not of unknown fate offers no reconciliation', async () => {
      const sent = { ...unknownSale, status: 'SENT' } as SubmissionForReview;
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [sent]);
      expect(fixture.nativeElement.textContent).not.toContain('invoices.detail.reconcile.authorize');
      await fixture.componentInstance.authorizeRetransmission(sent);
      expect(dialog.prompt).not.toHaveBeenCalled();
    });

    it('shows its exchanges and changes of state', () => {
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale]);
      fixture.componentInstance.toggleHistory(unknownSale);
      httpMock.expectOne(`${regime}/submissions/s-9/history`).flush({
        attempts: [{ id: 'a-1', attempt: 1, kind: 'TRANSMIT', environment: 'PRODUCTION', startedAt: '2026-12-14T09:00:00Z', finishedAt: '2026-12-14T09:00:30Z', delivery: 'UNKNOWN', outcome: 'UNKNOWN', httpStatus: null, trackingId: null, authorizedBy: null }],
        transitions: [{ id: 't-1', attempt: 1, fromStatus: 'PENDING', toStatus: 'UNKNOWN', trackingId: null, reason: 'einvoicing.do.send_outcome_unknown', actorId: null, reviewRequired: true, createdAt: '2026-12-14T09:00:30Z' }],
      });
      fixture.detectChanges();
      const region = fixture.nativeElement.querySelector('.authority-history') as HTMLElement;
      // In words, not codes: what the exchange was, whether it arrived, what came of it.
      expect(region.textContent).toContain('settings.fiscal.authority.attempt_transmit');
      expect(region.textContent).toContain('settings.fiscal.authority.delivery_unknown');
      expect(region.textContent).toContain('invoices.detail.regime.status.unknown');
      expect(region.textContent).toContain('invoices.detail.regime.status.pending → invoices.detail.regime.status.unknown');
      expect(region.textContent).toContain('einvoicing.do.send_outcome_unknown');
      expect(region.textContent).not.toMatch(/TRANSMIT|PENDING/);
      fixture.componentInstance.toggleHistory(unknownSale);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.authority-history')).toBeNull();
    });

    it("gives the current reason of a sale of unknown fate, not an earlier message", () => {
      const once = { ...unknownSale, messages: ['La autoridad no estaba disponible: quedó en contingencia.'] } as SubmissionForReview;
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [once]);
      const reason = fixture.nativeElement.querySelector('.authority-review__reason') as HTMLElement;
      expect(reason.textContent).toContain('einvoicing.do.send_outcome_unknown');
      expect(reason.textContent).not.toContain('contingencia');
    });

    it('gives this application\'s notice as the reason, and never the authority\'s words as if they were the cause (QA-25)', () => {
      const noticed = {
        ...unknownSale,
        lastError: 'einvoicing.do.send_outcome_unknown',
        messages: ['Recibido'],
        notice: { messageKey: 'einvoicing.submission_outcome_unknown_overdue', params: { hours: 30 }, since: '2026-12-14T10:00:00Z', at: '2026-12-15T16:00:00Z', occurrences: 3 },
      } as SubmissionForReview;
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [noticed]);
      const reason = fixture.nativeElement.querySelector('.authority-review__reason') as HTMLElement;
      expect(reason.textContent).toContain('einvoicing.submission_outcome_unknown_overdue');
      expect(reason.textContent).not.toContain('Recibido');

      const refused = { ...unknownSale, status: 'ERROR', lastError: 'einvoicing.document_refused_by_regime_rules', messages: [], notice: null } as SubmissionForReview;
      expect(fixture.componentInstance.reasonOf(refused)).toBe('settings.fiscal.authority.reason_refused');
    });

    it("names the authority from the company's invoicing context, before any country is loaded", () => {
      countries.currentCountry.set(null as never);
      try {
        create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale], undefined, { fiscalAuthority: 'DGII' });
        expect(fixture.componentInstance.fiscalAuthority()).toBe('DGII');
      } finally {
        countries.currentCountry.set({ fiscalAuthority: 'DGII' });
      }
    });

    it('retrying a document is changing an invoice: whoever may not is not offered it (V-06)', () => {
      create(dominican, null, [unknownSale], ['taxes:edit']);
      expect(fixture.nativeElement.textContent).toContain('settings.fiscal.authority.history');
      expect(fixture.nativeElement.textContent).not.toContain('invoices.detail.reconcile.ask_again');
    });

    it('offers no reconciliation without the edit permission, but still the history', () => {
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [unknownSale], ['taxes:view']);
      const text = fixture.nativeElement.textContent as string;
      expect(text).not.toContain('invoices.detail.reconcile.record_handle');
      expect(text).toContain('settings.fiscal.authority.history');
    });
  });

  describe('the DGII\'s words for a reader who works in English', () => {
    const NOT_DELEGATED: AuthorityMessageView = {
      text: 'El RNC del certificado no está delegado para realizar transacciones para el RNC: 131880738',
      code: null,
      language: 'es',
      messageKey: 'einvoicing.do.authority_message.certificate_not_delegated_for',
      params: { rnc: '131880738' },
    };
    beforeEach(() => {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', { 'einvoicing.do.authority_message.certificate_not_delegated_for': "The certificate's RNC is not delegated for RNC {{rnc}}." });
      TestBed.inject(LocaleStore).setLanguage('en');
      translate.use('en');
    });
    afterEach(() => TestBed.inject(LocaleStore).setLanguage('es'));

    it('says in English why the exchange stopped, with the DGII\'s Spanish beside it, marked as such', () => {
      create(
        { environment: 'PRODUCTION', offered: dominican.offered },
        { since: '2026-12-13T10:00:00Z', environment: 'PRODUCTION', certificateId: 'c-1', reason: NOT_DELEGATED.text, authorityMessages: [NOT_DELEGATED] },
      );
      const words = fixture.nativeElement.querySelector('.authority-alert__reason') as HTMLElement;
      expect(words.querySelector('.vx-authority-message__text')?.textContent).toBe("The certificate's RNC is not delegated for RNC 131880738.");
      expect(words.querySelector('q')?.textContent).toBe(NOT_DELEGATED.text);
      expect(words.querySelector('q')?.getAttribute('lang')).toBe('es');
    });

    it('quotes nobody where the DGII refused without a word', () => {
      create(
        { environment: 'PRODUCTION', offered: dominican.offered },
        { since: '2026-12-13T10:00:00Z', environment: 'PRODUCTION', certificateId: 'c-1', reason: null, authorityMessages: [] },
      );
      expect(fixture.nativeElement.querySelector('.authority-alert__reason')).toBeNull();
    });

    it('gives a document\'s reason and each exchange\'s words in English', () => {
      const row = {
        id: 's-3', invoiceId: 'i-3', posSaleId: null, posSaleReturnId: null, fiscalNumber: 'E310000000003', documentType: 'E31', status: 'SENT',
        environment: 'PRODUCTION', lastError: null, messages: [NOT_DELEGATED.text], authorityMessages: [NOT_DELEGATED],
        statusPolls: 2, reviewRequiredAt: '2026-12-14T10:00:00Z', sentAt: '2026-12-14T09:00:00Z',
      } as SubmissionForReview;
      create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [row]);
      expect(fixture.nativeElement.querySelector('.authority-review__reason').textContent).toBe("The certificate's RNC is not delegated for RNC 131880738.");

      fixture.componentInstance.toggleHistory(row);
      httpMock.expectOne(`${regime}/submissions/s-3/history`).flush({
        attempts: [{ id: 'a-3', attempt: 1, kind: 'TRANSMIT', environment: 'PRODUCTION', startedAt: '2026-12-14T09:00:00Z', finishedAt: '2026-12-14T09:00:01Z', delivery: 'DELIVERED', outcome: 'REJECTED', httpStatus: 200, trackingId: null, authorizedBy: null, messages: [NOT_DELEGATED.text], authorityMessages: [NOT_DELEGATED] }],
        transitions: [],
      });
      fixture.detectChanges();
      const said = fixture.nativeElement.querySelector('.authority-said') as HTMLElement;
      expect(said.textContent).toContain('settings.fiscal.authority.attempt_said');
      expect(said.querySelector('.vx-authority-message__text')?.textContent).toBe("The certificate's RNC is not delegated for RNC 131880738.");
    });
  });

  it('cannot be changed without the edit permission', () => {
    create(dominican, { since: '2026-12-13T10:00:00Z', environment: 'TEST', certificateId: null, reason: null }, [], ['taxes:view']);
    expect((fixture.nativeElement.querySelector('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="alert"] button')).toBeNull();
  });

  it('shows nothing in a market whose regime the product does not operate', () => {
    create({ environment: 'CERTIFICATION', offered: [] });
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });
});
