import { consentGiven } from '@virtex/shared/ui-consent';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { InvoiceDetailPage } from './detail.page';
import { offerOf, reasonOf } from '../../../../testing/document-actions';
import type { MenuItem } from '../../../shared/components/context-menu';
import { InvoicesService } from '../../../core/services/invoices';
import { notificationMock } from '../../../../testing/service-mocks';
import { NotificationService } from '../../../core/services/notification';
import { NEVER, of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { CounterpartyDeliveryView, CustomerAnswerView, EinvoicingService } from '../../../core/services/einvoicing';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';

describe('InvoiceDetailPage', () => {
  let component: InvoiceDetailPage;
  let fixture: ComponentFixture<InvoiceDetailPage>;
  let mockInvoicesService: Partial<Record<keyof InvoicesService, jest.Mock>>;
  let mockNotificationService: ReturnType<typeof notificationMock>;

  /** What the document's own bar offers. */
  const actions = () => (component as unknown as { actions: () => MenuItem[] }).actions();

  beforeEach(async () => {
    mockInvoicesService = {
      getInvoiceById: jest.fn().mockReturnValue(of({
        id: '1',
        invoiceNumber: 'INV-001',
        customerName: 'Test Customer',
        customerAddress: '123 Street',
        issueDate: '2023-01-01',
        dueDate: '2023-01-15',
        subtotal: 100,
        tax: 18,
        total: 118,
        status: 'Pending',
        lineItems: []
      })),
      // Whether the market issues debit notes through the product (FAC-INV-05).
      context: jest.fn().mockReturnValue(of({ debitNotes: false })),
      // What each of these answers is what a spec is about: until it says so, nothing has.
      getInvoices: jest.fn().mockReturnValue(NEVER),
      rejection: jest.fn().mockReturnValue(NEVER),
    };
    mockNotificationService = notificationMock();

    await TestBed.configureTestingModule({
      imports: [InvoiceDetailPage],
      providers: [
        { provide: InvoicesService, useValue: mockInvoicesService },
        { provide: NotificationService, useValue: mockNotificationService },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InvoiceDetailPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // V-14: a Dominican B02 was labelled «e-NCF», which is what the electronic series is called.
  it.each([
    [{ fiscalNumber: 'B0200000045', electronic: false }, 'invoices.detail.fiscal_number_printed'],
    [{ fiscalNumber: 'E320000000123', electronic: true }, 'invoices.detail.fiscal_number_electronic'],
    [{ fiscalNumber: null }, 'invoices.detail.fiscal_number'],
  ])('names the fiscal number by the type of its document: %p', (over, key) => {
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', type: 'INVOICE', status: 'Pending', total: 1, balance: 1, creditedTotal: 0, lineItems: [], ...over } as never);
    fixture.detectChanges();
    const labels = [...(fixture.nativeElement as HTMLElement).querySelectorAll('dt')].map((label) => label.textContent?.trim());
    expect(labels).toContain(key);
  });

  // FAC-INV-05: the screen offers a debit note only where the server would issue one.
  it('offers a debit note only in a market whose regime issues them', () => {
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', type: 'INVOICE', status: 'Pending', total: 2950, balance: 2950, creditedTotal: 0, lineItems: [] } as never);
    expect(component.debitNotesSupported()).toBe(false);
    expect(offerOf(actions()).absent).toContain('debit-note');
  });

  // QA-03: a credit note was issued from this screen against the rejected E310000000004.
  it('offers no note on a document the authority rejected, and offers them again once reissued', () => {
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', type: 'INVOICE', status: 'Pending', total: 2950, balance: 2950, creditedTotal: 0, lineItems: [] } as never);
    const collect = () => actions().find((action) => action.id === 'collect');
    expect(offerOf(actions()).free).toContain('credit-note');
    expect(collect()?.primary).toBe(true);
    component['rejectionRead'].set({ cause: 'REJECTED', numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [] });
    expect(reasonOf(actions(), 'credit-note')).toEqual({ key: 'invoices.detail.correct_it_first' });
    // It may still be collected, and it is not what the document asks for first (QA-20).
    expect(offerOf(actions()).free).toContain('collect');
    expect(collect()?.primary).toBe(false);
    // Reissued: the history stays, the document stands again.
    component['rejectionRead'].set({ cause: null, numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [{} as never] });
    expect(offerOf(actions()).free).toContain('credit-note');
  });

  // QA-05: an E44 with ITBIS, refused by the rules before it was sent, sat in error with no way out.
  it('a document the authority never received takes no note, and says why its rules refused it', () => {
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', type: 'INVOICE', status: 'Pending', total: 2950, balance: 2950, creditedTotal: 0, lineItems: [] } as never);
    component['rejectionRead'].set({
      cause: 'NEVER_DELIVERED',
      numberReusable: true,
      annulBlockedBy: null,
      reissueBlockedBy: null,
      messages: [],
      refusal: {
        issues: [{ field: 'IndicadorFacturacion', messageKey: 'einvoicing.do.document_type_cannot_carry_itbis', params: { line: 1, type: '44' } }],
        at: '2026-12-18T10:00:00.000Z',
      },
      history: [],
    });
    expect(component.neverReceived()).toBe(true);
    expect(component.rejectedByAuthority()).toBe(false);
    expect(reasonOf(actions(), 'credit-note')).toEqual({ key: 'invoices.detail.correct_it_first' });
    // Without a catalogue the key stands for its words: what matters is that each reason is shown.
    expect(component.refusalReasons()).toEqual([{ field: 'IndicadorFacturacion', text: 'einvoicing.do.document_type_cannot_carry_itbis' }]);
  });

  it('a document its rules refused is not «retried automatically», and is checked again on request', () => {
    const refused = { status: 'ERROR', lastError: 'einvoicing.document_refused_by_regime_rules' } as never;
    const failed = { status: 'ERROR', lastError: 'einvoicing.transport_failed' } as never;
    expect(component.refusedByRules(refused)).toBe(true);
    expect(component.submissionHint(refused).key).toBe('invoices.detail.regime.hint.refused');
    expect(component.refusedByRules(failed)).toBe(false);
    expect(component.submissionHint(failed).key).toBe('invoices.detail.regime.hint.error');
    expect(component.submissionHint({ status: 'WITHDRAWN' } as never).key).toBe('invoices.detail.regime.hint.withdrawn');
  });

  /**
   * QA-25: «Se reintenta automáticamente» was said of a document the outbox had stopped retrying,
   * the same error was listed once per attempt under «Mensajes de DGII», and «No se pudo contactar…»
   * stayed beside the acceptance. The hint says what happens next, as it is; this application's
   * notice is one line, apart and labelled as its own, with how often it was raised; the authority's
   * words are only its own.
   */
  describe('who says what about the document (QA-25)', () => {
    const submission = (changes: Record<string, unknown>) =>
      ({ id: 's1', status: 'ERROR', messages: [], lastError: 'einvoicing.submission_step_failed', reviewRequiredAt: null, nextAttemptAt: null, ...changes }) as never;

    it('says when the next attempt is, and that none comes once the outbox stopped', () => {
      const retried = component.submissionHint(submission({ nextAttemptAt: '2026-12-19T16:00:00Z' }));
      expect(retried.key).toBe('invoices.detail.regime.hint.error');
      expect(retried.params['when']).toEqual(expect.any(String));
      expect(String(retried.params['when'])).not.toBe('');
      expect(component.submissionHint(submission({ reviewRequiredAt: '2026-12-19T15:00:00Z' })).key).toBe('invoices.detail.regime.hint.review');
      expect(component.submissionHint(submission({ status: 'SENT', reviewRequiredAt: '2026-12-19T15:00:00Z' })).key).toBe('invoices.detail.regime.hint.review');
      // A verdict is final: a review mark left on it does not reopen it.
      expect(component.submissionHint(submission({ status: 'ACCEPTED', reviewRequiredAt: '2026-12-19T15:00:00Z' })).key).toBe('invoices.detail.regime.hint.accepted');
    });

    it('shows this application\'s notice once, labelled as its own, with how often it was raised', () => {
      const notice = {
        messageKey: 'einvoicing.transport.authority_unreachable',
        params: {},
        since: '2026-12-19T10:02:00Z',
        at: '2026-12-19T16:00:00Z',
        occurrences: 7,
      };
      const worded = component.submissionNotice(submission({ status: 'CONTINGENCY', notice }));
      expect(worded?.text).toBe('einvoicing.transport.authority_unreachable');
      expect(worded?.repeated).toBe('invoices.detail.regime.notice_repeated');
      expect(component.submissionNotice(submission({ notice: { ...notice, occurrences: 1 } }))?.repeated).toBeNull();
      expect(component.submissionNotice(submission({ status: 'ACCEPTED', notice: null }))).toBeNull();

      component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Pending', total: 118, balance: 118, lineItems: [] } as never);
      component['submissionRead'].set(submission({ status: 'CONTINGENCY', notice, messages: [] }));
      fixture.detectChanges();
      const panel = fixture.nativeElement.querySelector('[data-testid="product-notice"]') as HTMLElement;
      expect(panel.textContent).toContain('invoices.detail.regime.notice_from_product');
      expect(panel.textContent).toContain('einvoicing.transport.authority_unreachable');
      // The authority said nothing: no «Mensajes de …» list, and never our notice inside one.
      expect(fixture.nativeElement.querySelector('[data-testid="authority-messages"]')).toBeNull();
    });
  });

  it('says what the DGII rejected in the reader\'s language, now and on each archived attempt, with its own words beside it', () => {
    const said = {
      text: 'Certificado y/o firma inválida.', code: '1', language: 'es', messageKey: 'einvoicing.do.authority_message.signature_invalid', params: {},
    };
    const translate = TestBed.inject(TranslateService);
    const locale = TestBed.inject(LocaleStore);
    translate.setTranslation('en', { 'einvoicing.do.authority_message.signature_invalid': 'Invalid certificate and/or signature.' });
    locale.setLanguage('en');
    translate.use('en');
    try {
      component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Pending', total: 118, balance: 118, lineItems: [] } as never);
      component['submissionRead'].set({ id: 's1', status: 'REJECTED', messages: [said.text], authorityMessages: [said], lastError: null, reviewRequiredAt: null, nextAttemptAt: null } as never);
      component['rejectionRead'].set({
        cause: 'REJECTED', numberReusable: true, annulBlockedBy: null, reissueBlockedBy: null, messages: [said.text], refusal: null,
        history: [{ id: 'r1', fiscalNumber: 'E310000000004', rejectedAt: '2026-12-19T10:00:00Z', cause: 'REJECTED', resolution: null, messages: [said.text], authorityMessages: [said] }],
      } as never);
      fixture.detectChanges();
      for (const where of ['[data-testid="authority-messages"]', '[data-testid="rejection-history"]']) {
        const message = fixture.nativeElement.querySelector(`${where} vx-authority-message`) as HTMLElement;
        expect(message.querySelector('.vx-authority-message__text')?.textContent).toBe('Invalid certificate and/or signature.');
        expect(message.querySelector('q[lang="es"]')?.textContent).toBe('Certificado y/o firma inválida.');
      }
    } finally {
      locale.setLanguage('es');
    }
  });

  // R-16: an order of the online shop is looked up by the number the shop knows it by.
  it('states what the system that created it calls it, and nothing where no system did', () => {
    const meta = () => (fixture.nativeElement as HTMLElement).querySelector('[data-testid="invoice-facts"]')?.textContent ?? '';
    expect(meta()).not.toContain('invoices.detail.external_reference');
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Pending', total: 118, balance: 118, lineItems: [], externalReference: 'pedido-1042' } as never);
    fixture.detectChanges();
    expect(meta()).toContain('invoices.detail.external_reference');
    expect(meta()).toContain('pedido-1042');
  });

  /**
   * QA-20: the authority rejected E310000000004 and its header still read «Por cobrar», above the
   * card that asked for it to be reissued or annulled. A document the authority holds nothing valid
   * for reads «Sin validez fiscal», with why on hover; one it holds reads its status again.
   */
  it('heads a document without fiscal validity as such, not as owed, and says why', () => {
    const header = () => (fixture.nativeElement as HTMLElement).querySelector('.ds__status') as HTMLElement;
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Pending', total: 118, balance: 118, lineItems: [] } as never);
    fixture.detectChanges();
    expect(header().textContent?.trim()).toBe('invoices.status.pending');

    component['rejectionRead'].set({ cause: 'REJECTED', numberReusable: true, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [] });
    fixture.detectChanges();
    expect(header().textContent?.trim()).toBe('invoices.status.no_fiscal_validity');
    expect(header().className).toContain('vx-badge--danger');
    expect(header().getAttribute('title')).toBe('invoices.status.no_fiscal_validity_rejected');
    expect(component.standing().reasonKey).toBe('invoices.status.no_fiscal_validity_rejected');

    component['rejectionRead'].set({ cause: 'NEVER_DELIVERED', numberReusable: true, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [] });
    expect(component.standing().reasonKey).toBe('invoices.status.no_fiscal_validity_never_delivered');

    // Annulled, it is what its status says.
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Void', total: 118, balance: 0, lineItems: [] } as never);
    component['rejectionRead'].set({ cause: 'REJECTED', numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [] });
    fixture.detectChanges();
    expect(header().textContent?.trim()).toBe('invoices.status.void');
    expect(header().getAttribute('title')).toBeNull();
  });

  it('proposes a service for a charge and goods for a price increase, without deciding the tax', () => {
    component.startDebitNote();
    expect(component.debitLines()[0]).toMatchObject({ taxTreatment: 'TAXED', isService: true });
    component.setDebitReason('PRICE_INCREASE');
    expect(component.debitLines()[0].isService).toBe(false);
  });

  /**
   * The reason a note carries is the product's own, and the same taxonomy for either note. It used
   * to be the Dominican `CodigoModificacion`, which this screen could not offer at all.
   */
  it('asks why the credit note is issued, in terms no authority owns', () => {
    mockInvoicesService.createCreditNote = jest.fn().mockReturnValue(of({ invoiceNumber: 'NC-1' }));

    component.createCreditNote();
    expect(component.creditReasons).toContain('GOODS_RETURN');
    // A debit note's reason explains a charge added: a credit note is not offered one.
    expect(component.creditReasons).not.toContain('LATE_PAYMENT_INTEREST');
    expect(component.debitReasons).not.toContain('ANNULMENT');
    // One key family names both, so a reason reads the same wherever it is shown.
    expect(component.reasonKey('ANNULMENT')).toBe('invoices.adjustment_reason.annulment');
    expect(component.reasonKey('LATE_PAYMENT_INTEREST')).toBe('invoices.adjustment_reason.late_payment_interest');

    // The invoice the panel is confirming against, with a line to credit.
    component['invoiceRead'].set({ id: '1', lineItems: [{ id: 'line-1', quantity: 2, creditedQuantity: 0 }] } as never);
    component.setCreditAdjustmentReason('PRICE_REDUCTION');
    component.creditReason.set('Rebaja acordada con el cliente');
    component.setCreditQuantity('line-1', '1');
    component.confirmCredit(consentGiven('issue_credit_note'));

    expect(mockInvoicesService.createCreditNote).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({ action: 'issue_credit_note' }),
      expect.objectContaining({ adjustmentReason: 'PRICE_REDUCTION', reason: 'Rebaja acordada con el cliente' }),
    );
  });

  // Audit 2026-12-12, N-02: a rejected e-CF is reissued corrected, sending only what changed.
  it('reissues a rejected document with only the corrections the user made', () => {
    mockInvoicesService.reissueRejected = jest.fn().mockReturnValue(of({ invoiceNumber: 'INV-001', fiscalNumber: 'E310000000002' }));
    mockInvoicesService.rejection = jest.fn().mockReturnValue(of({ rejected: false, numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], history: [] }));
    const invoice = { id: '1', invoiceNumber: 'INV-001', customerName: 'Test Customer', customerTaxId: '131000001', customerAddress: '123 Street' } as never;
    component['invoiceRead'].set(invoice);

    component.openReissue(invoice);
    expect(component.reissueName()).toBe('Test Customer');
    component.reissueName.set('Cliente Corregido SRL');
    component.reissueReason.set('Razón social corregida');
    component.confirmReissue(consentGiven('reissue_rejected_invoice'));

    expect(mockInvoicesService.reissueRejected).toHaveBeenCalledWith('1', { reason: 'Razón social corregida', customerName: 'Cliente Corregido SRL' }, expect.objectContaining({ action: 'reissue_rejected_invoice' }));
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('invoices.detail.rejection.reissued', { number: 'E310000000002' });
    expect(component.reissuing()).toBe(false);
  });

  it('refuses a reissue without saying what was corrected', () => {
    mockInvoicesService.reissueRejected = jest.fn();
    const invoice = { id: '1', invoiceNumber: 'INV-001', customerName: 'Test Customer' } as never;
    component['invoiceRead'].set(invoice);
    component.openReissue(invoice);
    component.reissueReason.set('no');
    component.confirmReissue(consentGiven('reissue_rejected_invoice'));
    expect(mockInvoicesService.reissueRejected).not.toHaveBeenCalled();
    expect(mockNotificationService.showError).toHaveBeenCalledWith('invoices.detail.credit_note_reason_too_short');
  });

  // Audit 2026-12-12, N-01: the accepted e-CF is delivered to the buyer's receptor, retried on demand.
  it('shows where the delivery to the buyer stands and asks for another attempt', () => {
    const einvoicing = TestBed.inject(EinvoicingService);
    const failed = { id: 'd1', submissionId: 's1', fiscalNumber: 'E310000000001', counterpartyTaxId: '131246753', counterpartyName: 'Cliente SRL', status: 'FAILED', endpointHost: 'receptor.example.do', reasonCode: null, acknowledgementVerified: null, acknowledgedAt: null, attempts: 10, nextAttemptAt: null, lastError: 'einvoicing.delivery.unreachable (ECONNREFUSED)', messages: [], deliveredAt: null, hasAcknowledgement: false } as CounterpartyDeliveryView;
    jest.spyOn(einvoicing, 'getDelivery').mockReturnValue(of(failed));
    const retry = jest.spyOn(einvoicing, 'retryDelivery').mockReturnValue(of({ ...failed, status: 'DELIVERED', attempts: 1, hasAcknowledgement: true }));

    component['deliveryRead'].load();
    expect(component.delivery()?.status).toBe('FAILED');
    expect(component.deliveryMessage(failed.lastError)).toBe('einvoicing.delivery.unreachable');
    expect(component.deliveryMessage('El receptor dijo otra cosa')).toBe('El receptor dijo otra cosa');

    component.retryDelivery();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(component.delivery()?.status).toBe('DELIVERED');
    expect(component.deliveryBusy()).toBe(false);
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('invoices.detail.delivery.retried');
  });

  // QA-16: a customer's formal refusal was kept and no screen showed it.
  it('shows that the buyer refused the document, why, and what corrects it', () => {
    const einvoicing = TestBed.inject(EinvoicingService);
    const refused: CustomerAnswerView = { verdict: 'REJECTED', reason: 'Mercancía no recibida', customerTaxId: '131246753', verified: false, receivedAt: '2026-12-20T14:00:00Z' };
    jest.spyOn(einvoicing, 'getCustomerAnswer').mockReturnValue(of(refused));
    component['invoiceRead'].set({ id: '1', invoiceNumber: 'INV-001', dueDate: '2023-01-31', status: 'Pending', total: 118, balance: 118, lineItems: [] } as never);
    component['submissionRead'].set({ id: 's1', status: 'ACCEPTED', messages: [], lastError: null, reviewRequiredAt: null, nextAttemptAt: null } as never);

    component['customerAnswerRead'].load();
    fixture.detectChanges();

    const panel = fixture.nativeElement.querySelector('[role="status"][data-testid="customer-answer"]') as HTMLElement;
    expect(panel.className).toContain('banner-warning');
    for (const key of ['rejected', 'reason', 'unverified', 'rejected_help']) expect(panel.textContent).toContain(`invoices.detail.customer_answer.${key}`);

    component['customerAnswerRead'].set({ ...refused, verdict: 'ACCEPTED', reason: null, verified: true });
    fixture.detectChanges();
    expect(panel.className).not.toContain('banner-warning');
    expect(panel.textContent).toContain('invoices.detail.customer_answer.accepted');
    expect(panel.textContent).not.toContain('rejected_help');

    // The authority rejected it too: it has no validity, and a credit note is not what corrects it.
    component['customerAnswerRead'].set(refused);
    component['rejectionRead'].set({ cause: 'REJECTED', numberReusable: true, history: [] } as never);
    fixture.detectChanges();
    expect(panel.textContent).toContain('invoices.detail.customer_answer.rejected');
    expect(panel.textContent).not.toContain('rejected_help');
  });
});
