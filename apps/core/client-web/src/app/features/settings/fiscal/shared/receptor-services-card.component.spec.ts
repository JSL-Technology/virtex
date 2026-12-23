import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ReceptorServicesCardComponent } from './receptor-services-card.component';
import { ReceptorServices } from '../../data/fiscal-settings.service';
import { AuthService } from '../../../../core/services/auth';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { environment } from '../../../../../environments/environment';

/**
 * The company as an electronic receptor: shown only where the server says its market has one, with
 * the addresses to register, and the declaration of authentication saved as the regime setting.
 */
describe('ReceptorServicesCardComponent', () => {
  let fixture: ComponentFixture<ReceptorServicesCardComponent>;
  let httpMock: HttpTestingController;
  const servicesUrl = `${environment.apiUrl}/einvoicing/received/services`;
  const settingsUrl = `${environment.apiUrl}/einvoicing/regime/settings`;
  const base = 'https://erp.example.do/api/v1/einvoicing/do/receptor/101010632';
  const services: ReceptorServices = {
    ready: true,
    inboundAuthentication: false,
    baseUrl: base,
    authenticationUrl: `${base}/fe/autenticacion`,
    receptionUrl: `${base}/fe/recepcion/api/ecf`,
    commercialApprovalUrl: `${base}/fe/aprobacioncomercial/api/ecf`,
  };

  const create = (answer: ReceptorServices | null, held = ['taxes:edit']) => {
    TestBed.overrideProvider(AuthService, { useValue: authServiceMock({ user: { id: 'u1' }, permissions: held }) });
    fixture = TestBed.createComponent(ReceptorServicesCardComponent);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    httpMock.expectOne(servicesUrl).flush(answer);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ReceptorServicesCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  afterEach(() => httpMock.verify());

  it('shows nothing in a market without a receptor', () => {
    create(null);
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });

  it('lists the addresses to register', () => {
    create(services);
    const codes = [...fixture.nativeElement.querySelectorAll('code')].map((c: HTMLElement) => c.textContent?.trim());
    expect(codes).toEqual([base, services.receptionUrl, services.commercialApprovalUrl, services.authenticationUrl]);
  });

  it('saves the declaration as the regime setting and reads the receptor again', () => {
    create(services);
    const box: HTMLInputElement = fixture.nativeElement.querySelector('input[type="checkbox"]');
    box.checked = true;
    box.dispatchEvent(new Event('change'));

    const saved = httpMock.expectOne((r) => r.url === settingsUrl && r.method === 'PUT');
    expect(saved.request.body).toEqual({ inboundAuthentication: true });
    saved.flush({ environment: 'CERTIFICATION', inboundAuthentication: true });
    httpMock.expectOne(servicesUrl).flush({ ...services, inboundAuthentication: true });
  });

  it('cannot be changed without the edit permission', () => {
    create(services, ['taxes:view']);
    expect((fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement).disabled).toBe(true);
  });
});
