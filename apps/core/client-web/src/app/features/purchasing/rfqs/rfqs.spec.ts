import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import { RfqsPage } from './rfqs.page';
import { RfqNewPage } from './rfq-new.page';
import { RfqPage, standingOf } from './rfq.page';
import { PurchasingService, QuoteStanding, Rfq } from '../data/purchasing.service';
import { NotificationService } from '../../../core/services/notification';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';
import { agreedTo } from '../../../../testing/consequences';
import { partyChoice, provideChoices } from '../../../../testing/choices';

/**
 * A request for quotation has three windows (V-16): the list, the one it is written in and its own,
 * where it is sent, answered and awarded. They used to share one page.
 */
describe('requests for quotation', () => {
  const rfq = (over: Partial<Rfq> = {}): Rfq => ({
    id: 'r-1', number: 'RFQ-2026-000001', title: 'Papelería', status: 'SENT', requisitionId: null, currencyCode: 'DOP',
    responseDueDate: '2026-12-31', notes: null, awardedOrderId: null, awardReason: null, cancellationReason: null,
    lines: [
      { id: 'l-1', description: 'Resma A4', quantity: 10, unitOfMeasure: 'UND' },
      { id: 'l-2', description: 'Tóner', quantity: 2, unitOfMeasure: 'UND' },
    ] as Rfq['lines'],
    suppliers: [{ supplierId: 's-1', supplierName: 'Papelera Norte' }, { supplierId: 's-2', supplierName: 'Papelera Sur' }],
    ...over,
  });
  const standing = (over: Partial<QuoteStanding> = {}): QuoteStanding => ({
    quoteId: 'q-1', supplierId: 's-1', supplierName: 'Papelera Norte', total: 118, subtotal: 100, validUntil: '2026-12-31', leadTimeDays: 3,
    status: 'RECEIVED', complete: true, current: true, supplierActive: true, eligible: true, cheapest: true, ...over,
  });

  let purchasing: Record<string, jest.Mock>;
  const ask = jest.fn();
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: () => 'No se pudo cargar' };

  beforeEach(() => {
    jest.clearAllMocks();
    purchasing = {
      taxRates: jest.fn().mockReturnValue(of({ taxRates: [0.18, 0.16, 0], usualTaxRate: 0.18 })),
      rfqs: jest.fn().mockReturnValue(of([rfq()])),
      rfq: jest.fn().mockReturnValue(of(rfq())),
      rfqComparison: jest.fn().mockReturnValue(of({ rfqId: 'r-1', currencyCode: 'DOP', asOf: '2026-12-24', quotes: [standing(), standing({ quoteId: 'q-2', supplierId: 's-2', supplierName: 'Papelera Sur', cheapest: false, total: 236 })], lines: [] })),
      createRfq: jest.fn().mockReturnValue(of(rfq({ status: 'DRAFT' }))),
      sendRfq: jest.fn().mockReturnValue(of(rfq())),
      recordQuote: jest.fn().mockReturnValue(of({})),
      awardQuote: jest.fn().mockReturnValue(of({ id: 'po-9' })),
      listRequisitions: jest.fn().mockReturnValue(of({ rows: [{ id: 'req-1', number: 'REQ-1', status: 'APPROVED', totalAmount: 10 }, { id: 'req-2', number: 'REQ-2', status: 'DRAFT', totalAmount: 10 }] })),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: PurchasingService, useValue: purchasing },
        provideChoices({ suppliers: [partyChoice('s-1', { name: 'Papelera Norte' })] }),
        { provide: NotificationService, useValue: notifications },
        { provide: ConsequencesService, useValue: { ask } },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => path } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['procurement:view', 'procurement:manage', 'procurement:approve'] }) },
      ],
    });
  });

  it('lists them, each a link to its own page, and writes a new one in its own window', () => {
    const fixture = TestBed.createComponent(RfqsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.table-link')?.getAttribute('href')).toBe('/purchasing/rfqs/r-1');
    expect(host.querySelector('a.primary-button')?.getAttribute('href')).toBe('/purchasing/rfqs/new');
    expect(host.querySelector('input, select, form')).toBeNull();
  });

  describe('writing one', () => {
    function page() {
      const fixture = TestBed.createComponent(RfqNewPage);
      fixture.detectChanges();
      return fixture.componentInstance;
    }

    it('says what is missing and sends nothing', () => {
      const draft = page();
      draft.save();
      expect(purchasing['createRfq']).not.toHaveBeenCalled();
      expect(draft.problems().map((one) => one.message)).toEqual(expect.arrayContaining(['shell.problem_required', 'purchasing.rfqs.needs_supplier']));
    });

    it('invites each supplier once and sends the lines written on the page', () => {
      const draft = page();
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      draft.form.patchValue({ title: ' Papelería ' });
      draft.invited.setValue('s-1');
      draft.invited.setValue('s-1');
      expect(draft.suppliers.length).toBe(1);
      draft.lines.at(0).patchValue({ description: ' Resma A4 ', quantity: 10 });
      draft.save();
      expect(purchasing['createRfq']).toHaveBeenCalledWith({ title: 'Papelería', supplierIds: ['s-1'], lines: [{ description: 'Resma A4', quantity: 10 }] });
      expect(navigate).toHaveBeenCalledWith('/purchasing/rfqs/r-1');
    });

    it('takes the lines from an approved requisition, whatever was left written on the page', () => {
      const draft = page();
      jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      expect(draft.requisitions().map((one) => one.id)).toEqual(['req-1']);
      draft.form.patchValue({ title: 'Papelería', requisitionId: 'req-1' });
      draft.invited.setValue('s-1');
      draft.save();
      expect(purchasing['createRfq']).toHaveBeenCalledWith({ title: 'Papelería', supplierIds: ['s-1'], requisitionId: 'req-1' });
    });
  });

  describe('its own page', () => {
    function page() {
      const fixture = TestBed.createComponent(RfqPage);
      fixture.componentRef.setInput('id', 'r-1');
      fixture.detectChanges();
      return { page: fixture.componentInstance, host: fixture.nativeElement as HTMLElement };
    }

    it('names who was asked without reading the suppliers one by one', () => {
      expect(page().host.textContent).toContain('Papelera Norte, Papelera Sur');
    });

    it('does not compare a draft: nobody has been asked yet', () => {
      purchasing['rfq'].mockReturnValue(of(rfq({ status: 'DRAFT' })));
      page();
      expect(purchasing['rfqComparison']).not.toHaveBeenCalled();
    });

    it('records the prices given, with the tax as a rate, and refuses an answer without any', () => {
      const { page: one } = page();
      one.quote.patchValue({ supplierId: 's-1', validUntil: '2026-12-31' });
      one.recordQuote(rfq());
      expect(purchasing['recordQuote']).not.toHaveBeenCalled();
      expect(notifications.showError).toHaveBeenCalledWith('purchasing.rfqs.quote_incomplete');
      one.quote.patchValue({ prices: { 'l-1': { unitPrice: 230, taxRate: 0.18 } } });
      one.recordQuote(rfq());
      expect(purchasing['recordQuote']).toHaveBeenCalledWith('r-1', { supplierId: 's-1', validUntil: '2026-12-31', lines: [{ rfqLineId: 'l-1', unitPrice: 230, taxRate: 0.18 }] });
    });

    it('does not say a price has no tax when nobody wrote its rate', () => {
      const { page: one } = page();
      one.quote.patchValue({ supplierId: 's-1', validUntil: '2026-12-31', prices: { 'l-1': { unitPrice: 230 } } });
      one.recordQuote(rfq());
      expect(purchasing['recordQuote'].mock.calls[0][1].lines).toEqual([{ rfqLineId: 'l-1', unitPrice: 230 }]);
    });

    it('asks for a reason only when the winner is not the cheapest, and opens the order', async () => {
      const { page: one } = page();
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      ask.mockResolvedValueOnce(agreedTo('award_rfq')).mockResolvedValueOnce(null);
      await one.award(rfq(), standing(), 'DOP');
      expect(ask).toHaveBeenLastCalledWith('award_rfq', expect.objectContaining({ supplier: 'Papelera Norte' }));
      expect(navigate).toHaveBeenCalledWith('/purchasing/orders/po-9/edit');
      await one.award(rfq(), standing({ cheapest: false }), 'DOP');
      expect(ask).toHaveBeenLastCalledWith('award_dearer_rfq', expect.anything());
      expect(purchasing['awardQuote']).toHaveBeenCalledTimes(1);
    });

    it('says it could not be loaded, and does not show an empty request', () => {
      purchasing['rfq'].mockReturnValue(throwError(() => new Error('500')));
      const { host } = page();
      expect(host.textContent).toContain('No se pudo cargar');
      expect(host.querySelector('.doc-view')).toBeNull();
    });
  });

  it('says why a quotation cannot win, the first reason that applies', () => {
    expect(standingOf(standing()).key).toBe('purchasing.rfqs.cheapest');
    expect(standingOf(standing({ cheapest: false, complete: false, current: false })).key).toBe('purchasing.rfqs.incomplete');
    expect(standingOf(standing({ cheapest: false, current: false })).key).toBe('purchasing.rfqs.expired');
    expect(standingOf(standing({ cheapest: false, supplierActive: false })).key).toBe('purchasing.rfqs.blocked');
    expect(standingOf(standing({ status: 'DECLINED' })).key).toBe('purchasing.rfqs.quote_status.DECLINED');
    expect(standingOf(standing({ cheapest: false })).key).toBe('purchasing.rfqs.eligible');
  });
});
