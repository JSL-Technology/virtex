import { ComponentFixture, TestBed } from '@angular/core/testing';
import { InvoiceDetailPage } from './detail.page';
import { InvoicesService } from '../../../core/services/invoices';
import { NotificationService } from '../../../core/services/notification';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { CounterpartyDeliveryView, EinvoicingService } from '../../../core/services/einvoicing';

describe('InvoiceDetailPage', () => {
  let component: InvoiceDetailPage;
  let fixture: ComponentFixture<InvoiceDetailPage>;
  let mockInvoicesService: Partial<Record<keyof InvoicesService, jest.Mock>>;
  let mockNotificationService: Partial<Record<keyof NotificationService, jest.Mock>>;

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
    };
    mockNotificationService = {
      showError: jest.fn(),
    };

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

  // FAC-INV-05: the screen offers a debit note only where the server would issue one.
  it('offers a debit note only in a market whose regime issues them', () => {
    const issued = { type: 'INVOICE', status: 'Pending' } as never;
    expect(component.debitNotesSupported()).toBe(false);
    expect(component.canDebit(issued)).toBe(false);
  });

  // QA-03: a credit note was issued from this screen against the rejected E310000000004.
  it('offers no note on a document the authority rejected, and offers them again once reissued', () => {
    const issued = { type: 'INVOICE', status: 'Pending', total: 2950, creditedTotal: 0 } as never;
    expect(component.canCredit(issued)).toBe(true);
    component.rejection.set({ cause: 'REJECTED', numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [] });
    expect(component.canCredit(issued)).toBe(false);
    expect(component.canDebit(issued)).toBe(false);
    // Reissued: the history stays, the document stands again.
    component.rejection.set({ cause: null, numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], refusal: null, history: [{} as never] });
    expect(component.canCredit(issued)).toBe(true);
  });

  // QA-05: an E44 with ITBIS, refused by the rules before it was sent, sat in error with no way out.
  it('a document the authority never received takes no note, and says why its rules refused it', () => {
    const issued = { type: 'INVOICE', status: 'Pending', total: 2950, creditedTotal: 0 } as never;
    component.rejection.set({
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
    expect(component.canCredit(issued)).toBe(false);
    expect(component.canDebit(issued)).toBe(false);
    // Without a catalogue the key stands for its words: what matters is that each reason is shown.
    expect(component.refusalReasons()).toEqual([{ field: 'IndicadorFacturacion', text: 'einvoicing.do.document_type_cannot_carry_itbis' }]);
  });

  it('a document its rules refused is not «retried automatically», and is checked again on request', () => {
    const refused = { status: 'ERROR', lastError: 'einvoicing.document_refused_by_regime_rules' } as never;
    const failed = { status: 'ERROR', lastError: 'einvoicing.transport_failed' } as never;
    expect(component.refusedByRules(refused)).toBe(true);
    expect(component.submissionHint(refused)).toBe('invoices.detail.regime.hint.refused');
    expect(component.refusedByRules(failed)).toBe(false);
    expect(component.submissionHint(failed)).toBe('invoices.detail.regime.hint.error');
    expect(component.submissionHint({ status: 'WITHDRAWN' } as never)).toBe('invoices.detail.regime.hint.withdrawn');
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
    mockNotificationService.showSuccess = jest.fn();

    component.createCreditNote();
    expect(component.creditReasons).toContain('GOODS_RETURN');
    // A debit note's reason explains a charge added: a credit note is not offered one.
    expect(component.creditReasons).not.toContain('LATE_PAYMENT_INTEREST');
    expect(component.debitReasons).not.toContain('ANNULMENT');
    // One key family names both, so a reason reads the same wherever it is shown.
    expect(component.reasonKey('ANNULMENT')).toBe('invoices.adjustment_reason.annulment');
    expect(component.reasonKey('LATE_PAYMENT_INTEREST')).toBe('invoices.adjustment_reason.late_payment_interest');

    // The invoice the panel is confirming against, with a line to credit.
    component.invoice.set({ id: '1', lineItems: [{ id: 'line-1', quantity: 2, creditedQuantity: 0 }] } as never);
    component.setCreditAdjustmentReason('PRICE_REDUCTION');
    component.creditReason.set('Rebaja acordada con el cliente');
    component.setCreditQuantity('line-1', '1');
    component.confirmCredit();

    expect(mockInvoicesService.createCreditNote).toHaveBeenCalledWith(
      '1',
      expect.objectContaining({ adjustmentReason: 'PRICE_REDUCTION', reason: 'Rebaja acordada con el cliente' }),
    );
  });

  // Audit 2026-12-12, N-02: a rejected e-CF is reissued corrected, sending only what changed.
  it('reissues a rejected document with only the corrections the user made', () => {
    mockInvoicesService.reissueRejected = jest.fn().mockReturnValue(of({ invoiceNumber: 'INV-001', fiscalNumber: 'E310000000002' }));
    mockInvoicesService.rejection = jest.fn().mockReturnValue(of({ rejected: false, numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], history: [] }));
    mockNotificationService.showSuccess = jest.fn();
    const invoice = { id: '1', invoiceNumber: 'INV-001', customerName: 'Test Customer', customerTaxId: '131000001', customerAddress: '123 Street' } as never;
    component.invoice.set(invoice);

    component.openReissue(invoice);
    expect(component.reissueName()).toBe('Test Customer');
    component.reissueName.set('Cliente Corregido SRL');
    component.reissueReason.set('Razón social corregida');
    component.confirmReissue();

    expect(mockInvoicesService.reissueRejected).toHaveBeenCalledWith('1', { reason: 'Razón social corregida', customerName: 'Cliente Corregido SRL' });
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('invoices.detail.rejection.reissued', { number: 'E310000000002' });
    expect(component.reissuing()).toBe(false);
  });

  it('refuses a reissue without saying what was corrected', () => {
    mockInvoicesService.reissueRejected = jest.fn();
    const invoice = { id: '1', invoiceNumber: 'INV-001', customerName: 'Test Customer' } as never;
    component.invoice.set(invoice);
    component.openReissue(invoice);
    component.reissueReason.set('no');
    component.confirmReissue();
    expect(mockInvoicesService.reissueRejected).not.toHaveBeenCalled();
    expect(mockNotificationService.showError).toHaveBeenCalledWith('invoices.detail.credit_note_reason_too_short');
  });

  // Audit 2026-12-12, N-01: the accepted e-CF is delivered to the buyer's receptor, retried on demand.
  it('shows where the delivery to the buyer stands and asks for another attempt', () => {
    const einvoicing = TestBed.inject(EinvoicingService);
    const failed = { id: 'd1', submissionId: 's1', fiscalNumber: 'E310000000001', counterpartyTaxId: '131246753', counterpartyName: 'Cliente SRL', status: 'FAILED', endpointHost: 'receptor.example.do', reasonCode: null, acknowledgementVerified: null, acknowledgedAt: null, attempts: 10, nextAttemptAt: null, lastError: 'einvoicing.delivery.unreachable (ECONNREFUSED)', messages: [], deliveredAt: null, hasAcknowledgement: false } as CounterpartyDeliveryView;
    jest.spyOn(einvoicing, 'getDelivery').mockReturnValue(of(failed));
    const retry = jest.spyOn(einvoicing, 'retryDelivery').mockReturnValue(of({ ...failed, status: 'DELIVERED', attempts: 1, hasAcknowledgement: true }));
    mockNotificationService.showSuccess = jest.fn();

    component.loadDelivery();
    expect(component.delivery()?.status).toBe('FAILED');
    expect(component.deliveryMessage(failed.lastError)).toBe('einvoicing.delivery.unreachable');
    expect(component.deliveryMessage('El receptor dijo otra cosa')).toBe('El receptor dijo otra cosa');

    component.retryDelivery();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(component.delivery()?.status).toBe('DELIVERED');
    expect(component.deliveryBusy()).toBe(false);
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('invoices.detail.delivery.retried');
  });
});
