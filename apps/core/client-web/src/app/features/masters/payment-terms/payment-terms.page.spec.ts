import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of, throwError } from 'rxjs';

import { PaymentTermsPage, definitionOfRow } from './payment-terms.page';
import { PaymentTermException, PaymentTermRow, PaymentTermsService } from '../../../core/api/payment-terms.service';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { AuthService } from '../../../core/services/auth';

/**
 * The payment-terms master (ARQ-11). The page used to be a read-only tally of the free text and
 * day counts on customers; terms are a master now, and this is where they are created, edited,
 * made the default, retired, deleted, and where the migration's doubtful readings are reviewed.
 */
describe('PaymentTermsPage', () => {
  let fixture: ComponentFixture<PaymentTermsPage>;
  let page: PaymentTermsPage;
  let api: Record<'list' | 'exceptions' | 'create' | 'update' | 'setActive' | 'remove' | 'resolveException', jest.Mock>;
  let notifications: { showSuccess: jest.Mock; showHttpError: jest.Mock; httpErrorMessage: jest.Mock };
  let confirm: jest.Mock;

  const row = (overrides: Partial<PaymentTermRow> = {}): PaymentTermRow => ({
    id: 't-30',
    code: 'NET30',
    name: 'Neto 30',
    isDefault: false,
    isActive: true,
    earlyDiscountPercentage: null,
    earlyDiscountDays: null,
    installments: [{ sequence: 1, percentage: '100.00', dueDays: 30 }],
    version: 3,
    ...overrides,
  });
  const halfAndHalf = row({
    id: 't-5050',
    code: 'MITAD',
    name: '50/50',
    earlyDiscountPercentage: '2.00',
    earlyDiscountDays: 10,
    // Out of order on purpose: the API returns them as stored, the page orders them.
    installments: [
      { sequence: 2, percentage: '50.00', dueDays: 60 },
      { sequence: 1, percentage: '50.00', dueDays: 30 },
    ],
  });
  const exception: PaymentTermException = {
    id: 'x-1',
    partyType: 'SUPPLIER',
    partyId: 's-9',
    partyName: 'Suplidora',
    originalText: 'a convenir',
    originalDays: 45,
    assignedTermId: null,
    assignedTerm: null,
    reason: 'TEXT_NOT_UNDERSTOOD',
  };

  function create(rows: PaymentTermRow[] = [row(), halfAndHalf], exceptions: PaymentTermException[] = [exception]) {
    api = {
      list: jest.fn().mockReturnValue(of(rows)),
      exceptions: jest.fn().mockReturnValue(of(exceptions)),
      create: jest.fn().mockReturnValue(of(row())),
      update: jest.fn().mockReturnValue(of(row())),
      setActive: jest.fn().mockReturnValue(of(row())),
      remove: jest.fn().mockReturnValue(of(undefined)),
      resolveException: jest.fn().mockReturnValue(of(undefined)),
    };
    notifications = { showSuccess: jest.fn(), showHttpError: jest.fn(), httpErrorMessage: jest.fn().mockReturnValue('load failed') };
    confirm = jest.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [PaymentTermsPage, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: PaymentTermsService, useValue: api },
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: { confirm } },
        { provide: AuthService, useValue: { hasPermissions: () => true, isAuthenticated$: of(true), getPermissions$: () => of(['*']) } },
      ],
    });
    fixture = TestBed.createComponent(PaymentTermsPage);
    page = fixture.componentInstance;
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  it('lists the terms, inactive ones included, and the migration exceptions to review', () => {
    const text = create();
    expect(api.list).toHaveBeenCalledWith(true);
    expect(text).toContain('NET30');
    expect(text).toContain('MITAD');
    expect(text).toContain('a convenir');
    expect(page.installmentsOf(halfAndHalf)).toEqual([
      { percentage: 50, dueDays: 30 },
      { percentage: 50, dueDays: 60 },
    ]);
    expect(page.discountOf(halfAndHalf)).toEqual({ percentage: 2, withinDays: 10 });
    expect(page.partyRoute(exception)).toEqual(['/contacts/suppliers', 's-9', 'edit']);
  });

  it('says the list failed instead of showing an empty table', () => {
    TestBed.resetTestingModule();
    create();
    api.list.mockReturnValue(throwError(() => new Error('500')));
    page.load();
    expect(page.error()).toBe('load failed');
    expect(page.loading()).toBe(false);
  });

  it('creates a two-installment term with a discount, upper-cased, in the shape the API takes', () => {
    create();
    page.startNew();
    page.form.patchValue({ code: 'mitad-2', name: 'Mitad y mitad' });
    page.installments.at(0).patchValue({ percentage: 50, dueDays: 30 });
    expect(page.problem()).toBe('payment_terms.percentages_must_total_100');
    expect(page.percentageTotal()).toBe(50);
    // The next installment starts on what is left, thirty days later.
    page.addInstallment();
    expect(page.installments.at(1).value).toEqual({ percentage: 50, dueDays: 60 });
    page.form.patchValue({ hasDiscount: true, discountPercentage: 2, discountDays: 10 });
    expect(page.problem()).toBeNull();

    page.save();
    expect(api.create).toHaveBeenCalledWith({
      code: 'MITAD-2',
      name: 'Mitad y mitad',
      nameTranslations: {},
      isDefault: false,
      installments: [
        { percentage: 50, dueDays: 30 },
        { percentage: 50, dueDays: 60 },
      ],
      earlyPaymentDiscount: { percentage: 2, withinDays: 10 },
      version: undefined,
    });
    expect(notifications.showSuccess).toHaveBeenCalledWith('payment_terms.page.created');
    expect(page.editing()).toBeNull();
  });

  it("refuses what the API would refuse, with the API's own message, and sends nothing", () => {
    create();
    page.startNew();
    page.form.patchValue({ code: 'X', name: 'X' });
    // A discount for paying on or after the first due date is not an early-payment discount.
    page.form.patchValue({ hasDiscount: true, discountPercentage: 2, discountDays: 30 });
    expect(page.problem()).toBe('payment_terms.discount_invalid');
    page.save();
    expect(api.create).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain(
      'payment_terms.discount_invalid',
    );
  });

  it('edits a term under its version, with the code locked', () => {
    create();
    page.startEdit(halfAndHalf);
    expect(page.form.controls.code.disabled).toBe(true);
    expect(page.installments.length).toBe(2);
    page.form.patchValue({ name: 'Mitad' });
    page.save();
    expect(api.update).toHaveBeenCalledWith(
      't-5050',
      expect.objectContaining({ code: 'MITAD', name: 'Mitad', version: 3, earlyPaymentDiscount: { percentage: 2, withinDays: 10 } }),
    );
  });

  it("shows the server's refusal and keeps the editor open", () => {
    create();
    api.update.mockReturnValue(throwError(() => new Error('409')));
    page.startEdit(row());
    page.save();
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.any(Error), 'payment_terms.page.save_failed');
    expect(page.editing()).toBe('t-30');
    expect(page.busy()).toBe(false);
  });

  it('retires and reinstates a term', () => {
    create();
    page.toggleActive(row());
    expect(api.setActive).toHaveBeenCalledWith('t-30', false);
    page.toggleActive(row({ isActive: false }));
    expect(api.setActive).toHaveBeenCalledWith('t-30', true);
  });

  it('deletes only after the person confirms', async () => {
    create();
    confirm.mockResolvedValueOnce(false);
    await page.remove(row());
    expect(api.remove).not.toHaveBeenCalled();
    await page.remove(row());
    expect(api.remove).toHaveBeenCalledWith('t-30');
    expect(notifications.showSuccess).toHaveBeenCalledWith('payment_terms.page.deleted', { code: 'NET30' });
  });

  it('takes a reviewed exception off the list', () => {
    create();
    page.resolve(exception);
    expect(api.resolveException).toHaveBeenCalledWith('x-1');
    expect(page.exceptions()).toEqual([]);
  });

  it('reads a row the way the shared schedule needs it', () => {
    expect(definitionOfRow(row())).toEqual({ installments: [{ percentage: 100, dueDays: 30 }], earlyPaymentDiscount: null });
  });
});
