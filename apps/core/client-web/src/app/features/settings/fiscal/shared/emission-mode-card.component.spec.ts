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
  const context = (emissionMode: InvoicingContext['emissionMode']) =>
    ({ emissionModeApplies: true, emissionMode, fiscalAuthority: 'DGII', missing: [], fiscalDocumentTypes: [{ code: 'E31', labelKey: 'e31', issuable: true }] }) as unknown as InvoicingContext;

  function create(permissions: string[], mode: InvoicingContext['emissionMode']) {
    TestBed.configureTestingModule({
      imports: [EmissionModeCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions }) }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(EmissionModeCardComponent);
    fixture.componentRef.setInput('context', context(mode));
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
});
