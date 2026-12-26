import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EmissionModeCardComponent } from './emission-mode-card.component';
import { NotificationService } from '../../../../core/services/notification';
import { environment } from '../../../../../environments/environment';

/**
 * How the company issues, and whether it takes the filings its authority dispenses (R-19).
 *
 * The product decided for every company that issues only e-CF that its 607 and 608 were not owed,
 * on the strength of a DGII help-desk answer; an accountant who files them regardless had no way to
 * say so. The card offers the choice beside the emission mode it depends on, and saves it at once.
 */
describe('EmissionModeCardComponent — the dispensations the company takes', () => {
  let fixture: ComponentFixture<EmissionModeCardComponent>;
  let httpMock: HttpTestingController;
  const fiscal = `${environment.apiUrl}/organizations/settings/fiscal`;
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
  const dominican = {
    emissionModeApplies: true,
    fiscalAuthority: 'DGII',
    fiscalDocumentTypes: [{ code: 'E31', issuable: true }],
  };

  const create = (fields: Record<string, unknown>) => {
    fixture = TestBed.createComponent(EmissionModeCardComponent);
    fixture.componentRef.setInput('context', dominican as never);
    fixture.detectChanges();
    httpMock.expectOne(fiscal).flush({ section: 'fiscal', fields });
    fixture.detectChanges();
  };
  const box = () => fixture.nativeElement.querySelector('.dispensations input[type="checkbox"]') as HTMLInputElement;
  const toggle = () => {
    box().click();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    Object.values(notifications).forEach((mock) => mock.mockClear());
    await TestBed.configureTestingModule({
      imports: [EmissionModeCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: NotificationService, useValue: notifications }],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('takes them where the company never said otherwise, as the product always did', () => {
    create({ fiscalEmissionMode: 'ELECTRONIC' });
    expect(box().checked).toBe(true);
  });

  it('shows the company’s choice as it was saved', () => {
    create({ fiscalEmissionMode: 'ELECTRONIC', returnDispensations: 'IGNORE' });
    expect(box().checked).toBe(false);
  });

  it('saves a declined dispensation at once, and says so', () => {
    create({ fiscalEmissionMode: 'ELECTRONIC' });
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    toggle();

    const request = httpMock.expectOne(fiscal);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ fields: { returnDispensations: 'IGNORE' } });
    request.flush({ section: 'fiscal', fields: { returnDispensations: 'IGNORE' } });

    expect(notifications.showSuccess).toHaveBeenCalledWith('settings.fiscal.dispensations.saved');
    expect(changed).toHaveBeenCalled();
    expect(fixture.componentInstance.applyDispensations()).toBe(false);
  });

  it('puts the choice back when the server refuses it', () => {
    create({ fiscalEmissionMode: 'ELECTRONIC' });
    toggle();
    httpMock.expectOne(fiscal).flush({ messageKey: 'errors.forbidden' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();

    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), 'settings.fiscal.dispensations.save_failed');
    expect(fixture.componentInstance.applyDispensations()).toBe(true);
    expect(box().checked).toBe(true);
  });

  it('is not offered where the market has one kind of document only', () => {
    fixture = TestBed.createComponent(EmissionModeCardComponent);
    fixture.componentRef.setInput('context', { ...dominican, emissionModeApplies: false } as never);
    fixture.detectChanges();
    // No mode to read either: nothing is asked of the server.
    expect(fixture.nativeElement.querySelector('.dispensations')).toBeNull();
  });
});
