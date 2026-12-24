import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '../../../../core/services/auth';
import { InvoicingContext } from '../../../../core/services/invoices';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { EmissionModeCardComponent } from './emission-mode-card.component';

describe('EmissionModeCardComponent', () => {
  let fixture: ComponentFixture<EmissionModeCardComponent>;
  let http: HttpTestingController;
  const context = (emissionMode: InvoicingContext['emissionMode'], more: Partial<InvoicingContext> = {}) =>
    ({ emissionModeApplies: true, emissionMode, ...more, fiscalAuthority: 'DGII', missing: [], fiscalDocumentTypes: [{ code: 'E31', labelKey: 'e31', issuable: true }] }) as unknown as InvoicingContext;

  function create(permissions: string[], mode: InvoicingContext['emissionMode'], more: Partial<InvoicingContext> = {}) {
    TestBed.configureTestingModule({
      imports: [EmissionModeCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions }) }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(EmissionModeCardComponent);
    fixture.componentRef.setInput('context', context(mode, more));
    fixture.detectChanges();
  }
  const root = () => fixture.nativeElement as HTMLElement;
  const chosen = () => root().querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value;

  // It asked the company's settings, which only who may change them may read: everybody else was refused
  // and saw «both», whatever the company had chosen.
  it('shows the mode of the company to whoever may only look, and asks the server for nothing', () => {
    create(['taxes:view'], 'ELECTRONIC');
    http.expectNone(() => true);
    expect(chosen()).toBe('ELECTRONIC');
    expect(root().querySelector('fieldset')?.disabled).toBe(true);
  });

  it('saves a choice at once, and has what depends on it read again', () => {
    create(['settings:edit_company'], 'BOTH');
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    fixture.componentInstance.select('TRADITIONAL');
    const request = http.expectOne((one) => one.method === 'PATCH');
    expect(request.request.body).toEqual({ fields: { fiscalEmissionMode: 'TRADITIONAL' } });
    request.flush({ fields: {} });
    expect(changed).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('context', context('TRADITIONAL'));
    fixture.detectChanges();
    expect(chosen()).toBe('TRADITIONAL');
  });

  it('goes back to the mode of the company when it could not be saved', () => {
    create(['settings:edit_company'], 'BOTH');
    fixture.componentInstance.select('ELECTRONIC');
    http.expectOne((one) => one.method === 'PATCH').flush({}, { status: 500, statusText: 'error' });
    fixture.detectChanges();
    expect(chosen()).toBe('BOTH');
    expect(fixture.componentInstance.saving()).toBe(false);
  });

  /**
   * The filings its authority dispenses (R-19). The product decided for every company that issues only
   * e-CF that its 607 and 608 were not owed; an accountant who files them regardless could not say so.
   */
  describe('the dispensations the company takes', () => {
    const box = () => root().querySelector<HTMLInputElement>('.dispensations input[type="checkbox"]');

    it('takes them where the company never said otherwise, as the product always did', () => {
      create(['settings:edit_company'], 'ELECTRONIC');
      expect(box()?.checked).toBe(true);
    });

    it('shows the choice of the company to whoever may only look, and does not let them change it', () => {
      create(['taxes:view'], 'ELECTRONIC', { appliesReturnDispensations: false });
      expect(box()?.checked).toBe(false);
      expect(root().querySelector('fieldset')?.disabled).toBe(true);
    });

    it('saves a declined dispensation at once, and has what depends on it read again', () => {
      create(['settings:edit_company'], 'ELECTRONIC');
      const changed = jest.fn();
      fixture.componentInstance.changed.subscribe(changed);
      box()?.click();
      const request = http.expectOne((one) => one.method === 'PATCH');
      expect(request.request.body).toEqual({ fields: { returnDispensations: 'IGNORE' } });
      request.flush({ fields: {} });
      expect(changed).toHaveBeenCalledTimes(1);
      expect(fixture.componentInstance.applyDispensations()).toBe(false);
    });

    it('puts the choice back when the server refuses it', () => {
      create(['settings:edit_company'], 'ELECTRONIC');
      box()?.click();
      // While it is being saved the box is as it was left, and cannot be pressed again.
      fixture.detectChanges();
      expect(box()).toMatchObject({ checked: false, disabled: true });
      http.expectOne((one) => one.method === 'PATCH').flush({}, { status: 403, statusText: 'Forbidden' });
      fixture.detectChanges();
      expect(fixture.componentInstance.applyDispensations()).toBe(true);
      expect(box()?.checked).toBe(true);
    });

    it('is not offered where the market has one kind of document only', () => {
      create(['settings:edit_company'], undefined, { emissionModeApplies: false });
      expect(box()).toBeNull();
    });
  });
});
