import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BrandingService, CompanyBranding } from './branding';
import { environment } from '../../../environments/environment';

/**
 * The company logo comes from the server, every time, and is never kept in this browser.
 *
 * Its address is a signed link that expires within hours, and `localStorage` is shared by every
 * company and every person who signs in on the same browser: a kept link painted one company's
 * logo — or a dead image — on another's screen until the server answered.
 */
describe('BrandingService — the logo', () => {
  const url = `${environment.apiUrl}/organizations/branding`;
  const link = 'https://api.example.com/api/v1/storage/objects?key=bG9nb3M&expires=1&signature=s';
  const company: CompanyBranding = { accentColor: '#112233', fontFamily: 'Inter', borderRadius: 6, logoUrl: link };

  const start = () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(BrandingService);
    TestBed.flushEffects();
    return { service, http: TestBed.inject(HttpTestingController) };
  };

  beforeEach(() => localStorage.clear());
  afterEach(() => TestBed.resetTestingModule());

  it('shows the logo the server sends, and keeps no copy of its link', () => {
    const { service, http } = start();
    service.follow('org-a');
    http.expectOne(url).flush(company);
    TestBed.flushEffects();

    expect(service.logoUrl()).toBe(link);
    expect(localStorage.getItem('branding_logoUrl')).toBeNull();
    expect(localStorage.getItem('branding_settings')).not.toContain('logoUrl');
    expect(JSON.parse(localStorage.getItem('branding_settings') ?? '{}').accentColor).toBe('#112233');
  });

  it('a new logo does not undo the colour being tried out, and another company does', () => {
    const { service, http } = start();
    service.follow('org-a');
    http.expectOne(url).flush(company);
    service.updateSettings({ accentColor: '#abcdef' });

    service.uploadLogo(new File([''], 'logo.png')).subscribe();
    http.expectOne(`${url}/logo`).flush({ ...company, logoUrl: `${link}2` });
    expect(service.settings()).toMatchObject({ accentColor: '#abcdef', logoUrl: `${link}2` });
    expect(service.previewDiffers()).toBe(true);

    service.follow('org-b');
    http.expectOne(url).flush({ accentColor: '#001122', fontFamily: 'Inter', borderRadius: 4, logoUrl: null });
    expect(service.settings()).toMatchObject({ accentColor: '#001122', logoUrl: null });
  });

  it('starts with no logo, and removes the link an earlier version kept', () => {
    localStorage.setItem('branding_logoUrl', '/uploads/logos/another-company/1.png');
    localStorage.setItem('branding_settings', JSON.stringify({ accentColor: '#445566', logoUrl: '/uploads/logos/x/2.png' }));

    const { service } = start();

    expect(service.logoUrl()).toBeNull();
    expect(service.settings().accentColor).toBe('#445566');
    expect(localStorage.getItem('branding_logoUrl')).toBeNull();
    expect(localStorage.getItem('branding_settings')).not.toContain('logoUrl');
  });
});
