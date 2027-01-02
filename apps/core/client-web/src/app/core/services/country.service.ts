import { visitorRegion } from '../i18n/visitor-region';
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, shareReplay, tap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { GeoLocationService } from './geo-location.service';

export interface AdministrativeDivision {
  code: string;
  name: string;
}

/**
 * One country's fiscal configuration, exactly as the backend publishes it.
 *
 * This used to be a hand-written remapping of whatever a backend strategy's `getConfig()` returned
 * — four different shapes across four strategies — with a `|| '.*'` on the tax-id pattern and a
 * catch-all fallback that also produced `'.*'`. That meant a network hiccup silently turned tax-id
 * validation off, and the user was told the value was fine right up until the server rejected it.
 *
 * The shape now mirrors `PublicCountryConfig` on the server, field for field. There is no defaulting
 * and no fallback object: if the country cannot be loaded, the form says so rather than pretending.
 */
export type TaxpayerKind = 'company' | 'individual';

/** One entry of a tax authority's published catalogue. */
export interface FiscalFieldOption {
  code: string;
  label: string;
  /** Catalogue key of the label, where the option is a category read in the reader's language. */
  labelKey?: string;
  appliesTo?: TaxpayerKind[];
  /** The first-level division of the address the entry lies in: offered only within it. */
  division?: string;
  /** In a multi-valued field: an answer that stands alone, never chosen beside another. */
  exclusive?: boolean;
  /** Offered only beside these answers of another field (Mexico's use of the CFDI, by regime). */
  onlyWith?: { key: string; codes: string[] };
}

/**
 * A fiscal datum the country requires beyond name, tax id and address.
 *
 * Declared by the server and rendered generically here, so opening a market is a change to one
 * list on the backend rather than a new branch in this component.
 */
export interface FiscalFieldSpec {
  key: string;
  label: string;
  /** Catalogue key of the label; absent, `label` is shown as the authority words it. */
  labelKey?: string;
  help?: string;
  /** Catalogue key of the help; absent, `help` is shown as it is. */
  helpKey?: string;
  required: boolean;
  type: 'select' | 'text';
  /** True when the authority admits several answers at once (Colombia's DIAN responsibilities). */
  multiple?: boolean;
  options?: FiscalFieldOption[];
  /** The codes mean nothing to whoever answers: only the labels are shown. */
  hideCodes?: boolean;
  pattern?: string;
  example?: string;
  appliesTo?: TaxpayerKind[];
  /** A buyer field required only of a buyer that states a tax ID: see `buyerFieldsBinding`. */
  requiredOf?: 'identified';
  /**
   * Whether it is answered follows another answer of the same profile: required when `key` holds one
   * of `requiredFor`, not asked when it holds one of `refusedFor`, optional otherwise (see
   * `buyerFieldsBinding`). Brazil's buyer states its Inscrição Estadual as a contribuinte de ICMS.
   */
  dependsOn?: { key: string; requiredFor: readonly string[]; refusedFor: readonly string[] };
  /**
   * The authority asks it of every document, not only of the company: the company's answer is the
   * default each document starts with, and a document may state its own (the Dominican
   * «Tipo de ingreso», declared in each e-CF and each 607 line).
   */
  documentLevel?: boolean;
}

export interface CountryConfig {
  countryCode: string;
  name: string;
  currency: string;
  locale: string;
  phoneCode: string;
  fiscalAuthority: string;

  taxIdLabel: string;
  taxIdExample: string;
  taxIdPattern: string;
  taxIdHasCheckDigit: boolean;

  individualDocument: { code: string; label: string; pattern: string } | null;

  address: {
    divisionLabel: string;
    divisions?: AdministrativeDivision[];
    /** The market's name for the locality line where it is not the city (Chile's «Comuna»), translated; null otherwise. */
    localityLabel: string | null;
    postalCodeLabel: string;
    postalCodePattern?: string;
    postalCodeRequired: boolean;
  };

  electronicInvoicing: { required: boolean; regime: string | null };

  /**
   * Whether the product can issue documents for this country's regime yet.
   *
   * `available` means a fiscal adapter exists. `preview` means the ERP works but that country's
   * e-invoicing is not implemented, and the signup form has to say so before payment instead of
   * promising a regime it cannot satisfy.
   */
  marketStatus: 'available' | 'preview';
  /** Whether statutory payroll is computed for this market (JUR-02). */
  payrollAvailable?: boolean;

  /** Whether the form must ask company versus natural person. */
  taxpayerKindRequired: boolean;

  /** The country's extra fiscal fields, rendered generically. */
  fiscalFields: FiscalFieldSpec[];

  dateFormat: string;
  thousandSeparator: string;
  decimalSeparator: string;
}

export interface SupportedCountry {
  countryCode: string;
  name: string;
  currency: string;
  callingCode: string;
}

/** The result of resolving a tax id with the country's registry. */
export interface TaxIdLookupResult {
  countryCode: string;
  taxId: string;
  valid: boolean;
  found: boolean;
  legalName: string | null;
  status: string | null;
}

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  USD: '$', DOP: 'RD$', MXN: '$', COP: '$', CLP: '$', PEN: 'S/', ARS: '$', BRL: 'R$',
  UYU: '$U', PYG: '₲', BOB: 'Bs', VES: 'Bs.', PAB: 'B/.', CRC: '₡', GTQ: 'Q', HNL: 'L', NIO: 'C$',
};

@Injectable({ providedIn: 'root' })
export class CountryService {
  private http = inject(HttpClient);
  private geoLocation = inject(GeoLocationService);

  /** The country currently selected, or null while it is loading or has failed to load. */
  readonly currentCountry = signal<CountryConfig | null>(null);

  /** True when the last attempt to load a country configuration failed. */
  readonly loadFailed = signal(false);

  /**
   * The country in force, lower-case for URLs; until one is loaded, the visitor's likely one from
   * their browser (`visitorRegion`). It used to be the Dominican Republic for everybody.
   */
  readonly currentCountryCode = computed(
    () => this.currentCountry()?.countryCode.toLowerCase() ?? (visitorRegion() ?? '').toLowerCase(),
  );

  readonly currencySymbol = computed(() => {
    const currency = this.currentCountry()?.currency;
    return currency ? (CURRENCY_SYMBOLS[currency] ?? currency) : '';
  });

  private configCache = new Map<string, Observable<CountryConfig>>();
  private supportedCountries$?: Observable<SupportedCountry[]>;

  /**
   * The countries a tenant can actually be registered in.
   *
   * Served from the backend, which reads the same list the provisioning does. The signup form used
   * to hardcode eight countries; two of them had no fiscal region, so choosing one produced a
   * tenant with no chart of accounts and no taxes, and said nothing about it.
   */
  getSupportedCountries(): Observable<SupportedCountry[]> {
    this.supportedCountries$ ??= this.http
      .get<SupportedCountry[]>(`${environment.apiUrl}/localization/countries`)
      .pipe(
        // A failure is not cached: the next caller (the picker's retry) asks again.
        tap({ error: () => (this.supportedCountries$ = undefined) }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    return this.supportedCountries$;
  }

  /**
   * Forget the cached country list, so the next call asks the server again.
   *
   * For the country picker's "retry": a list that failed to load must be fetchable again without
   * reloading the page (QA A-13).
   */
  resetSupportedCountries(): void {
    this.supportedCountries$ = undefined;
  }

  /**
   * Detect the visitor's country by IP and load its configuration.
   *
   * Without an answer, the country their browser's language suggests when the product serves it,
   * and otherwise the first market the product serves — never a market assumed for everybody.
   */
  detectAndSetCountry(): void {
    const load = (code: string) => this.getCountryConfig(code).subscribe({ error: () => undefined });
    const fallback = () =>
      this.getSupportedCountries().subscribe({
        next: (countries) => {
          const browser = visitorRegion();
          const code = countries.find((c) => c.countryCode === browser)?.countryCode ?? countries[0]?.countryCode;
          if (code) load(code);
        },
        error: () => undefined,
      });
    this.geoLocation.getGeoLocation().subscribe({
      next: (res) => (res?.country ? load(res.country) : fallback()),
      error: () => fallback(),
    });
  }

  /**
   * Load one country's configuration.
   *
   * Errors propagate. The previous implementation swallowed them and installed a fabricated config
   * whose tax-id pattern was `.*` — so a failed request left the form accepting any tax id and
   * submitting a payload the server would reject. Callers
   * that need to survive a failure handle it explicitly; `loadFailed` lets the UI say what happened.
   */
  getCountryConfig(code: string): Observable<CountryConfig> {
    const normalized = (code ?? '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      const cached = this.currentCountry();
      if (cached) return of(cached);
      // Not a country code: the visitor's likely one, if it is one at all.
      const visitor = visitorRegion();
      return visitor ? this.getCountryConfig(visitor) : throwError(() => new Error(`Not a country code: "${code}"`));
    }

    const current = this.currentCountry();
    if (current?.countryCode === normalized) {
      return of(current);
    }

    let request = this.configCache.get(normalized);
    if (!request) {
      request = this.http
        .get<CountryConfig>(`${environment.apiUrl}/localization/config/${normalized}`)
        .pipe(shareReplay({ bufferSize: 1, refCount: false }));
      this.configCache.set(normalized, request);
    }

    return request.pipe(
      tap({
        next: (config) => {
          this.currentCountry.set(config);
          this.loadFailed.set(false);
        },
        error: () => {
          // Do not install a fabricated configuration. A country whose rules could not be loaded
          // is a country the form must not let the user submit under.
          this.configCache.delete(normalized);
          this.loadFailed.set(true);
        },
      }),
    );
  }

  /**
   * Resolve a tax id with the country's registry, to pre-fill the legal name.
   *
   * Advisory only. `valid` is computed from the check digit and is what registration acts on;
   * `found` merely says whether a registry answered, and a registry being down must never stop
   * somebody from signing up.
   */
  lookupTaxId(taxId: string, countryCode: string): Observable<TaxIdLookupResult> {
    return this.http.get<TaxIdLookupResult>(
      `${environment.apiUrl}/localization/lookup/${encodeURIComponent(taxId)}?country=${encodeURIComponent(countryCode)}`,
    );
  }
}
