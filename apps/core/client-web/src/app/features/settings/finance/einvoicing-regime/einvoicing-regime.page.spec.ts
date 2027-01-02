import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EinvoicingRegimePage } from './einvoicing-regime.page';
import type { TenantCountryPackResponse } from '@virtex/shared/types';
import { provideMutableTestCountryPack, testCountryPack } from '../../../../core/api/country-pack.service.testing';
import {
  FiscalRange,
  FiscalRegimeSettings,
  MarketCoverage,
} from '../../../../core/api/fiscal-settings.service';
import { FiscalRangesCardComponent } from '../../fiscal/shared';
import { By } from '@angular/platform-browser';
import { environment } from '../../../../../environments/environment';

/**
 * The screen that makes six markets issuable.
 *
 * The regimes are implemented and the documents are built and signed, but a Chilean tenant cannot
 * issue without a CAF and an Ecuadorean one without an emission point. Until this page existed the
 * only way to supply either was an `INSERT`, so the product refused to issue — correctly — with
 * nowhere for the tenant to go.
 *
 * What the tests below pin is the part that would fail quietly: which fields a market is asked
 * for, and which kind of material its ranges carry. The ranges themselves are the shared card's
 * (`fiscal-ranges-card.component.spec.ts`), the same in every market.
 */
describe('EinvoicingRegimePage', () => {
  let fixture: ComponentFixture<EinvoicingRegimePage>;
  let component: EinvoicingRegimePage;
  let httpMock: HttpTestingController;

  const localization = `${environment.apiUrl}/localization`;
  const regime = `${environment.apiUrl}/einvoicing/regime`;
  let transmission: Record<string, unknown> = {
    countryCode: 'CL', transmissionEndpoint: null, statusEndpoint: null, soapAction: null,
    credentialScheme: null, hasCredential: false, credentialUpdatedAt: null, configured: false,
  };

  const coverageFor = (countryCode: string): MarketCoverage => ({
    countryCode,
    capabilities: [{ capability: 'electronicInvoicing', level: 'needs-credentials' }],
  });

  const range = (overrides: Partial<FiscalRange> = {}): FiscalRange => ({
    id: 'range-1',
    documentType: '33',
    series: '',
    startsAt: 1,
    endsAt: 100,
    currentSequence: 0,
    remaining: 100,
    isActive: true,
    validUntil: '2027-12-31',
    authorizationCode: 'CAF-2026-33',
    hasSecret: true,
    secretKind: 'AUTHORISED_FOLIOS',
    runningLow: false,
    expired: false,
    ...overrides,
  });

  /**
   * What each market declares about its regime, as the country pack publishes it.
   *
   * The page used to carry this itself, keyed by country code; the test therefore proved the
   * client's own copy of the list rather than the market's declaration.
   */
  const REGIMES: Record<string, TenantCountryPackResponse['einvoicing']> = {
    DO: { regime: 'DGII e-CF', required: true, channel: 'CERTIFICATE', settingsFields: [], rangeSecret: null },
    EC: {
      regime: 'SRI Comprobantes Electrónicos',
      required: true,
      channel: 'ENDPOINT',
      settingsFields: ['establishment', 'emissionPoint', 'numericCode'],
      rangeSecret: null,
    },
    BR: {
      regime: 'NF-e',
      required: true,
      channel: 'ENDPOINT',
      // Each NF-e draws its own numeric code (B03-10): it is not asked (F-53a).
      settingsFields: ['stateCode', 'municipalityCode'],
      rangeSecret: null,
    },
    // The SII, like the DGII, is reached with the certificate of whoever sends (F-48).
    CL: {
      regime: 'SII DTE',
      required: true,
      channel: 'CERTIFICATE',
      settingsFields: ['originCity', 'issuerResolutionNumber', 'issuerResolutionDate'],
      rangeSecret: 'AUTHORISED_FOLIOS',
    },
    CO: { regime: 'DIAN Factura Electrónica', required: true, channel: 'ENDPOINT', settingsFields: ['resolutionNumber'], rangeSecret: 'TECHNICAL_KEY' },
    PE: { regime: 'SUNAT CPE', required: true, channel: 'ENDPOINT', settingsFields: [], rangeSecret: null },
    MX: { regime: 'CFDI 4.0', required: true, channel: 'ENDPOINT', settingsFields: [], rangeSecret: null },
    AR: { regime: 'AFIP CAE', required: true, channel: 'ENDPOINT', settingsFields: [], rangeSecret: null },
    // A market whose law has a regime the product does not operate: no channel to configure.
    PA: { regime: 'DGI SFEP', required: true, channel: null, settingsFields: [], rangeSecret: null },
    US: { regime: null, required: false, channel: null, settingsFields: [], rangeSecret: null },
  };

  const packs = provideMutableTestCountryPack();

  beforeEach(async () => {
    // The pack outlives one test, so each starts from the same market and says which it wants.
    packs.set(testCountryPack({ countryCode: 'DO', einvoicing: REGIMES['DO'] }));
    await TestBed.configureTestingModule({
      imports: [EinvoicingRegimePage],
      providers: [provideHttpClient(), provideHttpClientTesting(), packs.provider],
    }).compileComponents();

    fixture = TestBed.createComponent(EinvoicingRegimePage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => {
    // The authority card's own reads, which its own spec covers.
    const answers: Record<string, unknown> = {
      'submissions/review': [],
      'authority/suspension': { suspension: null },
      'authority/status': null,
      environment: { environment: 'CERTIFICATION', offered: ['CERTIFICATION', 'PRODUCTION'] },
    };
    for (const request of httpMock.match((r) => r.url.startsWith(`${regime}/`) && r.url.slice(regime.length + 1) in answers)) {
      if (!request.cancelled) request.flush(answers[request.request.url.slice(regime.length + 1)] as never);
    }
    httpMock.verify();
  });

  const flush = (
    countryCode: string,
    settings: FiscalRegimeSettings | null = null,
    ranges: FiscalRange[] = [],
  ) => {
    // The market is what its own package declares: the page reads it, it does not keep a list.
    packs.set(testCountryPack({ countryCode, einvoicing: REGIMES[countryCode] ?? REGIMES['US'] }));
    httpMock.expectOne((r) => r.url === `${localization}/fiscal-coverage`).flush(coverageFor(countryCode));
    httpMock.expectOne((r) => r.url === `${regime}/settings` && r.method === 'GET').flush(settings);
    httpMock.expectOne((r) => r.url === `${regime}/transmission` && r.method === 'GET').flush(transmission);
    httpMock.expectOne((r) => r.url === `${localization}/fiscal-document-types`).flush(documentTypes);
    // A market with one kind of document and no certificate on this screen's tests: the shared
    // cards (emission mode, certificate) have nothing further to ask for.
    httpMock.expectOne((r) => r.url === `${environment.apiUrl}/invoices/context`).flush({
      ready: true,
      missing: [],
      countryCode,
      baseCurrency: 'USD',
      taxRates: [],
      taxRequiresConfiguration: false,
      fiscalDocumentTypes: [],
      emissionModeApplies: false,
      certificateRequired: false,
      serviceChargeRate: 0,
      defaultPaymentTermDays: 0,
      today: '2026-10-11',
    });
    fixture.detectChanges();
    // A market with a regime shows the ranges card, which reads the ranges itself.
    if (component.hasRegime()) {
      httpMock.expectOne((r) => r.url === `${regime}/ranges` && r.method === 'GET').flush(ranges);
      fixture.detectChanges();
    }
  };

  const card = (): FiscalRangesCardComponent =>
    fixture.debugElement.query(By.directive(FiscalRangesCardComponent)).componentInstance as FiscalRangesCardComponent;

  const documentTypes = [
    { code: '33', labelKey: 'fiscal.cl.33', name: 'Factura Electrónica', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', isCreditNote: false, requiresBuyerTaxId: false },
    { code: '61', labelKey: 'fiscal.cl.61', name: 'Nota de Crédito Electrónica', sequenceFormat: null, expirationRequired: false, isElectronic: true, side: 'sales', isCreditNote: true, requiresBuyerTaxId: false },
  ];

  it('asks an Ecuadorean tenant for their emission point and nothing Brazilian', () => {
    flush('EC');

    // The server refuses on exactly what it is missing. This is the same list, from the side that
    // asks for it — and asking an Ecuadorean tenant for an IBGE municipality code would produce a
    // form nobody can complete and a support conversation about a field that does not apply.
    expect(component.fields()).toEqual(['establishment', 'emissionPoint', 'numericCode']);
    expect(component.needs('municipalityCode')).toBe(false);
  });

  it('asks a Brazilian tenant for their IBGE codes', () => {
    flush('BR');
    expect(component.needs('stateCode')).toBe(true);
    expect(component.needs('municipalityCode')).toBe(true);
    expect(component.needs('emissionPoint')).toBe(false);
    // Its NF-e draws its numeric code for each document: a setting for it was one code in every key.
    expect(component.needs('numericCode')).toBe(false);
  });

  it('says plainly that a market with no regime has nothing to configure', () => {
    flush('PA');

    expect(component.hasRegime()).toBe(false);
    // An empty form would invite the tenant to fill it in and wait for something to happen.
    expect(fixture.nativeElement.textContent).toContain('settings.pages.einvoicing.no_regime');
  });

  it('sends only the fields the market uses', () => {
    flush('CL');

    component.settingsForm.patchValue({
      originCity: 'Santiago',
      // Left over from a market this tenant is not in. Sending it would store a blank where the
      // server expects two digits or nothing at all.
      stateCode: '',
      municipalityCode: '',
    });
    component.saveSettings();

    const saved = httpMock.expectOne((r) => r.url === `${regime}/settings` && r.method === 'PUT');
    // Never the environment: it changes through its own, re-authenticated control (F-01).
    // Only the city of origin: the giro, the activity code and the comuna are the company's own
    // profile, stored once (L-8b3c).
    expect(saved.request.body).toEqual({
      originCity: 'Santiago',
    });
    saved.flush({ environment: 'PRODUCTION' });
  });

  it("sends a Chilean tenant's SII resolution as the schema has it: a number with its date", () => {
    flush('CL', {
      environment: 'CERTIFICATION',
      issuerResolutionNumber: 80,
      issuerResolutionDate: '2014-08-22',
    } as FiscalRegimeSettings);
    // What is stored comes back as the form holds it.
    expect(component.settingsForm.controls.issuerResolutionNumber.value).toBe('80');
    expect(component.settingsForm.controls.issuerResolutionDate.value).toBe('2014-08-22');

    component.settingsForm.patchValue({ issuerResolutionNumber: '0', issuerResolutionDate: '2026-01-15' });
    component.saveSettings();

    const saved = httpMock.expectOne((r) => r.url === `${regime}/settings` && r.method === 'PUT');
    // Number 0 is a number, not a blank: it is sent.
    expect(saved.request.body).toEqual({ issuerResolutionNumber: 0, issuerResolutionDate: '2026-01-15' });
    saved.flush({ environment: 'CERTIFICATION' });
  });

  it('refuses a resolution number of more than six digits before asking the server', () => {
    flush('CL');
    component.settingsForm.patchValue({ issuerResolutionNumber: '1234567', issuerResolutionDate: '2014-08-22' });
    component.saveSettings();
    httpMock.expectNone((r) => r.url === `${regime}/settings` && r.method === 'PUT');
    expect(component.settingsForm.controls.issuerResolutionNumber.invalid).toBe(true);
  });

  it("shows the ranges card the market's types, and the card asks for the material its market's ranges carry", () => {
    flush('CO', null, [range({ secretKind: 'TECHNICAL_KEY' })]);

    // The card reads it from the market itself, so the fiscal page's copy asks for it too (F-48).
    expect(card().secretKind()).toBe('TECHNICAL_KEY');
    expect(card().documentTypes().map((type) => type.code)).toEqual(['33', '61']);
    expect(card().ranges()).toHaveLength(1);
  });

  it('tells a Chilean tenant where its certificate and folios live, and still asks for its SII resolution', () => {
    flush('CL');

    // Nothing to contract: no endpoint, no credential, and the certificate, the CAF and the
    // emission mode are the fiscal section's.
    expect(fixture.nativeElement.textContent).toContain('settings.pages.einvoicing.configured_elsewhere');
    expect(fixture.nativeElement.querySelector('.e-transmission')).toBeNull();
    expect(fixture.debugElement.query(By.directive(FiscalRangesCardComponent))).toBeNull();
    // What the envío's carátula declares is the company's to say, and this is where it says it.
    const form = fixture.nativeElement.querySelector('.e-settings') as HTMLElement;
    expect(form.querySelector('[formcontrolname="issuerResolutionNumber"]')).not.toBeNull();
    expect(form.querySelector('[formcontrolname="issuerResolutionDate"]')).not.toBeNull();
    expect(form.querySelector('[formcontrolname="originCity"]')).not.toBeNull();
  });

  it('shows a Dominican tenant nothing to fill in here: its regime asks for no field', () => {
    flush('DO');
    expect(fixture.nativeElement.textContent).toContain('settings.pages.einvoicing.configured_elsewhere');
    expect(fixture.nativeElement.querySelector('.e-settings')).toBeNull();
  });

  it('asks for no authority material where the market issues none with its ranges', () => {
    flush('EC');
    expect(card().secretKind()).toBeNull();
  });

  it('renders stored nulls as empty fields rather than the string "null"', () => {
    flush('CL', {
      environment: 'CERTIFICATION',
      originCity: null,
    } as FiscalRegimeSettings);

    expect(component.settingsForm.controls.originCity.value).toBe('');
  });

  describe('transmission (FAC-EINV-04)', () => {
    it('never shows the stored credential, only that one is stored', () => {
      transmission = { ...transmission, transmissionEndpoint: 'https://pac.example.com/stamp', credentialScheme: 'BEARER', hasCredential: true, configured: true };
      try {
        flush('MX');
        expect(component.transmissionForm.getRawValue().credential).toBe('');
        expect(fixture.nativeElement.textContent).toContain('settings.pages.einvoicing.transmission.credential_stored');
      } finally {
        transmission = { ...transmission, hasCredential: false, configured: false, transmissionEndpoint: null };
      }
    });

    it('a blank credential keeps the stored one; a typed one replaces it', () => {
      flush('MX');
      component.transmissionForm.patchValue({ transmissionEndpoint: 'https://pac.example.com/stamp', credential: '' });
      component.saveTransmission();
      const kept = httpMock.expectOne((r) => r.url === `${regime}/transmission` && r.method === 'PUT');
      expect('credential' in kept.request.body).toBe(false);
      kept.flush({ ...transmission, configured: true });
      httpMock.match(() => true);

      component.transmissionForm.patchValue({ credential: 'nuevo-token' });
      component.saveTransmission();
      const replaced = httpMock.expectOne((r) => r.url === `${regime}/transmission` && r.method === 'PUT');
      expect(replaced.request.body.credential).toBe('nuevo-token');
    });

    it('refuses an endpoint that is not HTTPS before asking the server', () => {
      flush('MX');
      component.transmissionForm.patchValue({ transmissionEndpoint: 'http://pac.example.com/stamp' });
      component.saveTransmission();
      httpMock.expectNone((r) => r.url === `${regime}/transmission` && r.method === 'PUT');
    });
  });
});
