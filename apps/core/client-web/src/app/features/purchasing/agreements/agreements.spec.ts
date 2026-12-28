import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';
import { PurchaseAgreementsPage } from './agreements.page';
import { PurchaseAgreementNewPage } from './agreement-new.page';
import { PurchaseAgreementPage } from './agreement.page';
import { PurchaseAgreement, PurchasingService } from '../data/purchasing.service';
import { NotificationService } from '../../../core/services/notification';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';
import { partyChoice, provideChoices } from '../../../../testing/choices';

/** A purchase agreement has three windows (V-16): the list, the one it is written in and its own. */
describe('purchase agreements', () => {
  const agreement = (over: Partial<PurchaseAgreement> = {}): PurchaseAgreement => ({
    id: 'a-1', number: 'CTR-2026-000001', title: 'Papel 2026', supplierId: 's-1', supplierName: 'Papelera Norte', status: 'ACTIVE',
    validFrom: '2026-01-01', validTo: '2026-12-31', currencyCode: 'DOP', maxAmount: 5000, closeReason: null, usedAmount: 1380, remainingAmount: 3620,
    usage: [
      { agreementLineId: 'l-1', description: 'Resma A4', unitPrice: 230, maxQuantity: 10, usedQuantity: 6, remainingQuantity: 4 },
      { agreementLineId: 'l-2', description: 'Tóner', unitPrice: 3300, maxQuantity: null, usedQuantity: 0, remainingQuantity: null },
    ],
    releases: [],
    ...over,
  });

  let purchasing: Record<string, jest.Mock>;
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: () => 'No se pudo cargar' };

  beforeEach(() => {
    jest.clearAllMocks();
    purchasing = {
      taxRates: jest.fn().mockReturnValue(of({ taxRates: [0.18, 0.16, 0], usualTaxRate: 0.18 })),
      agreements: jest.fn().mockReturnValue(of([agreement()])),
      agreement: jest.fn().mockReturnValue(of(agreement())),
      createAgreement: jest.fn().mockReturnValue(of(agreement({ status: 'DRAFT' }))),
      releaseAgreement: jest.fn().mockReturnValue(of({ id: 'po-9' })),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: PurchasingService, useValue: purchasing },
        provideChoices({ suppliers: [partyChoice('s-1', { name: 'Papelera Norte' })] }),
        { provide: NotificationService, useValue: notifications },
        { provide: ConsequencesService, useValue: { ask: jest.fn() } },
        { provide: ActiveOrganizationService, useValue: { urlFor: (path: string) => path } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['procurement:view', 'procurement:manage', 'procurement:approve'] }) },
      ],
    });
  });

  it('lists them with their supplier, each a link to its own page', () => {
    const fixture = TestBed.createComponent(PurchaseAgreementsPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.table-link')?.getAttribute('href')).toBe('/purchasing/agreements/a-1');
    expect(host.querySelector('a.primary-button')?.getAttribute('href')).toBe('/purchasing/agreements/new');
    expect(host.querySelector('tbody')?.textContent).toContain('Papelera Norte');
    expect(host.querySelector('input, select, form')).toBeNull();
  });

  describe('writing one', () => {
    function page() {
      const fixture = TestBed.createComponent(PurchaseAgreementNewPage);
      fixture.detectChanges();
      return fixture.componentInstance;
    }

    it('names the fields that are missing and sends nothing', () => {
      const draft = page();
      draft.save();
      expect(purchasing['createAgreement']).not.toHaveBeenCalled();
      expect(draft.problems().map((one) => one.fieldId)).toEqual(expect.arrayContaining(['title', 'supplierId', 'validFrom', 'validTo']));
    });

    it('refuses a validity that ends before it starts', () => {
      const draft = page();
      draft.form.patchValue({ title: 'Papel', supplierId: 's-1', validFrom: '2026-12-31', validTo: '2026-01-01' });
      draft.lines.at(0).patchValue({ description: 'Resma', unitPrice: 230 });
      draft.save();
      expect(purchasing['createAgreement']).not.toHaveBeenCalled();
      expect(draft.problems().map((one) => one.message)).toContain('shell.problem_date_order');
    });

    it('sends the prices with the tax and the ceilings that were written, and no other', () => {
      const draft = page();
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      draft.form.patchValue({ title: ' Papel ', supplierId: 's-1', validFrom: '2026-01-01', validTo: '2026-12-31' });
      draft.lines.at(0).patchValue({ description: 'Resma', unitPrice: 230, taxRate: 0.18, maxQuantity: 10 });
      draft.addLine();
      draft.lines.at(1).patchValue({ description: 'Tóner', unitPrice: 3300 });
      draft.save();
      expect(purchasing['createAgreement']).toHaveBeenCalledWith({
        title: 'Papel', supplierId: 's-1', validFrom: '2026-01-01', validTo: '2026-12-31',
        lines: [{ description: 'Resma', unitPrice: 230, taxRate: 0.18, maxQuantity: 10 }, { description: 'Tóner', unitPrice: 3300 }],
      });
      expect(navigate).toHaveBeenCalledWith('/purchasing/agreements/a-1');
    });
  });

  describe('its own page', () => {
    function page() {
      const fixture = TestBed.createComponent(PurchaseAgreementPage);
      fixture.componentRef.setInput('id', 'a-1');
      fixture.detectChanges();
      return { page: fixture.componentInstance, host: fixture.nativeElement as HTMLElement };
    }

    it('releases an order for the quantities written, and opens it', () => {
      const { page: one } = page();
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      one.releaseOrder(agreement());
      expect(notifications.showError).toHaveBeenCalledWith('purchasing.agreements.release_empty');
      one.release.patchValue({ 'l-1': 3 });
      one.releaseOrder(agreement());
      expect(purchasing['releaseAgreement']).toHaveBeenCalledWith('a-1', [{ agreementLineId: 'l-1', quantity: 3 }]);
      expect(navigate).toHaveBeenCalledWith('/purchasing/orders/po-9/edit');
    });

    it('offers no release while it is not in force', () => {
      purchasing['agreement'].mockReturnValue(of(agreement({ status: 'DRAFT' })));
      expect(page().host.querySelector('.lines-table input')).toBeNull();
    });

    it('says it could not be loaded, and does not show an empty agreement', () => {
      purchasing['agreement'].mockReturnValue(throwError(() => new Error('500')));
      const { host } = page();
      expect(host.textContent).toContain('No se pudo cargar');
      expect(host.querySelector('.doc-view')).toBeNull();
    });
  });
});
