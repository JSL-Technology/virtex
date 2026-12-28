import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../../../../core/services/auth';
import { InvoicingContext } from '../../../../core/services/invoices';
import { authServiceMock } from '../../../../../testing/service-mocks';
import { SigningCertificateCardComponent } from './signing-certificate-card.component';

/**
 * The company's private key: even listing it takes `settings:edit_company`. The card was drawn for
 * whoever reads the fiscal set-up, its list was refused and it said there was no certificate (V-06).
 */
describe('SigningCertificateCardComponent', () => {
  const setup = (held: string[], certificateRequired = true) => {
    TestBed.configureTestingModule({
      imports: [SigningCertificateCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: held }) },
      ],
    });
    const fixture = TestBed.createComponent(SigningCertificateCardComponent);
    fixture.componentRef.setInput('context', { certificateRequired, fiscalAuthority: 'DGII' } as InvoicingContext);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController) };
  };
  const listed = (http: HttpTestingController) => http.match((request) => request.url.includes('certificate'));

  it('without the permission it is neither drawn nor asked for', () => {
    const { fixture, http } = setup(['settings:view']);
    expect(listed(http)).toHaveLength(0);
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });

  it('with it, the company’s certificates are listed once', () => {
    const { fixture, http } = setup(['settings:edit_company']);
    fixture.detectChanges();
    expect(listed(http)).toHaveLength(1);
    expect((fixture.nativeElement as HTMLElement).querySelector('input[type="file"]')).not.toBeNull();
  });

  it('a market that does not sign with a certificate asks for none', () => {
    const { http } = setup(['settings:edit_company'], false);
    expect(listed(http)).toHaveLength(0);
  });
});
