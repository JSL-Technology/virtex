import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../../environments/environment';
import { IssuerStanding } from '../../../../core/api/taxpayers.service';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { IssuerStandingCardComponent } from './issuer-standing-card.component';

/** ADR-0034: the company is told why nothing is going out, and somebody can answer for it. */
describe('IssuerStandingCardComponent', () => {
  let fixture: ComponentFixture<IssuerStandingCardComponent>;
  let http: HttpTestingController;
  let allowed: boolean;
  const prompt = jest.fn();
  const notifications = { showHttpError: jest.fn(), showSuccess: jest.fn() };
  const url = `${environment.apiUrl}/issuer-standing`;
  const source = { authority: 'DGII', publication: 'Registro', versionId: 3, publishedOn: '2026-12-20' };
  const stopped: IssuerStanding = { stopped: true, status: 'SUSPENDED', source, overriddenUntil: null };

  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => root().textContent ?? '';
  const show = (standing: IssuerStanding, sends = true) => {
    fixture = TestBed.createComponent(IssuerStandingCardComponent);
    fixture.componentRef.setInput('sends', sends);
    fixture.detectChanges();
    http.expectOne(url).flush(standing);
    fixture.detectChanges();
  };

  beforeEach(() => {
    allowed = true;
    prompt.mockReset();
    notifications.showSuccess.mockReset();
    TestBed.configureTestingModule({
      imports: [IssuerStandingCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateService({ lang: 'es' }),
        { provide: AuthService, useValue: { hasPermissions: () => allowed } },
        { provide: DialogService, useValue: { prompt } },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('is not there while the company is listed as active, or nobody can say', () => {
    show({ stopped: false, status: null, source, overriddenUntil: null });
    expect(root().querySelector('section')).toBeNull();
  });

  it('says what stopped and why, and resumes it with a reason', async () => {
    show(stopped);
    expect(text()).toContain('taxpayer_registry.issuer.stopped_title');
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);

    prompt.mockResolvedValueOnce(null);
    root().querySelector('button')?.click();
    await Promise.resolve();
    http.expectNone(`${url}/override`);

    prompt.mockResolvedValueOnce('Ya está regularizado, lo muestra la oficina virtual');
    root().querySelector('button')?.click();
    await Promise.resolve();
    const request = http.expectOne(`${url}/override`);
    expect(request.request.body).toEqual({ reason: 'Ya está regularizado, lo muestra la oficina virtual' });
    request.flush({ ...stopped, stopped: false, overriddenUntil: '2027-01-22T10:00:00.000Z' });
    fixture.detectChanges();
    expect(text()).toContain('taxpayer_registry.issuer.answered_until');
    expect(root().querySelector('button')).toBeNull();
    expect(changed).toHaveBeenCalled();
  });

  it('does not say that something stopped in a company that sends nothing for real yet', () => {
    show(stopped, false);
    expect(text()).toContain('taxpayer_registry.issuer.title');
    expect(text()).toContain('taxpayer_registry.issuer.not_sending');
    expect(text()).not.toContain('taxpayer_registry.issuer.stopped_title');
    expect(root().querySelector('button')).toBeNull();
  });

  it('sends whoever may not answer for it to somebody who may', () => {
    allowed = false;
    show(stopped);
    expect(root().querySelector('button')).toBeNull();
    expect(text()).toContain('taxpayer_registry.issuer.ask_administrator');
  });
});
