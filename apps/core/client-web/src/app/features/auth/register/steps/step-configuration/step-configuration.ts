import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import {
  CountryService,
  type FiscalFieldSpec,
  type SupportedCountry,
  type TaxpayerKind,
} from '../../../../../core/services/country.service';
import { AuthInputComponent } from '../../../components/auth-input/auth-input.component';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { CountryNamesService } from '../../../../../core/i18n/countries';
import { CountryFlagComponent } from '../../../../../shared/components/country-flag/country-flag.component';
import { VxOptionCodePipe, fiscalOptionsFor } from '../../../../../shared/components/fiscal-fields';
import { AddressModelService } from '../../../../../core/api/address-model.service';
import { type AddressLines, addressLineLabel, bindAddressLines } from '../../../../../shared/components/address-lines';

/**
 * The fiscal identity step: country, tax id, and the fiscal address.
 *
 * Three things changed here, and all three were correctness rather than presentation.
 *
 *   1. The country list was hardcoded to eight entries in this component, disagreeing with the six
 *      seeded on the server and the three in `libs/api/country`. Choosing Costa Rica or Peru — both
 *      offered here — produced a tenant with no fiscal region, no chart of accounts and no taxes,
 *      and the signup still reported success. The list now comes from the server.
 *   2. The tax-id label and placeholder were read from `formSchema`, a field no backend strategy
 *      ever populated, so every country showed the generic label and an empty placeholder.
 *   3. There was no address beyond a free-text line on a later step. No electronic-invoicing regime
 *      in these markets can be satisfied from that, and United States sales tax cannot be computed
 *      without a state and a ZIP.
 */
@Component({
  selector: 'app-step-configuration',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, TranslateModule, AuthInputComponent, CountryFlagComponent, VxOptionCodePipe, ...VX_FORM_A11Y],
  templateUrl: './step-configuration.html',
  styleUrls: ['./step-configuration.scss'],
})
export class StepConfiguration implements OnInit {
  @Input() group!: FormGroup;

  /** Raised when the taxpayer kind changes, so the parent can rebuild the fiscal controls. */
  @Output() taxpayerKindChanged = new EventEmitter<void>();

  /** Raised when the division of the address changes: the answers that are places within it follow. */
  @Output() divisionChanged = new EventEmitter<void>();

  public countryService = inject(CountryService);
  private router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly addressModels = inject(AddressModelService);
  private readonly destroyRef = inject(DestroyRef);

  readonly countries = signal<SupportedCountry[]>([]);
  private readonly countryNames = inject(CountryNamesService);

  /**
   * The supported countries named in the reader's language and sorted as it sorts. The API names
   * them in English, so a Spanish signup listed «United States» among «República Dominicana» and
   * «México» (QA U11).
   */
  readonly countryOptions = computed(() => {
    const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
    return this.countries()
      .map((country) => ({ code: country.countryCode, name: this.countryNames.nameOf(country.countryCode) || country.name }))
      .sort((a, b) => collator.compare(a.name, b.name));
  });
  readonly countriesFailed = signal(false);

  readonly config = computed(() => this.countryService.currentCountry());
  private readonly config$ = toObservable(this.config);

  /**
   * The address lines of the company's country (F-53a): its parts, the localities of the division
   * where the authority codes them. Bound once the group arrives.
   */
  protected lines: AddressLines | null = null;
  private readonly address = computed(() => this.config()?.address ?? null);
  /** The parts of the street line the country's documents state apart (Brazil's número, bairro). */
  readonly parts = computed(() => this.address()?.parts ?? []);
  /** The locality is chosen from the authority's catalogue, within the division (Brazil's município). */
  readonly localityCoded = computed(() => this.address()?.locality.coded ?? false);

  ngOnInit(): void {
    this.lines = bindAddressLines({
      group: this.group,
      holder: 'company',
      models: this.config$.pipe(map((config) => config?.address ?? null)),
      service: this.addressModels,
      destroyRef: this.destroyRef,
    });
  }

  /** A line's name in the reader's language, or the authority's own word (CEP, ZIP code). */
  protected lineLabel(name: { label: string; labelKey: string | null }): string {
    return addressLineLabel(name, (key) => this.translate.instant(key));
  }
  /** The selected country in the reader's language, for the sentences that name it. */
  readonly configCountryName = computed(() => {
    const config = this.config() as { countryCode?: string; code?: string; name?: string } | null;
    return this.countryNames.nameOf(config?.countryCode ?? config?.code) || config?.name || '';
  });

  /** The country's first-level divisions, when it publishes a coded catalogue. */
  readonly divisions = computed(() => this.config()?.address.divisions ?? null);

  /** Whether this country issues a different identifier to companies and to natural persons. */
  readonly taxpayerKindRequired = computed(() => this.config()?.taxpayerKindRequired ?? false);

  /** The country's extra fiscal fields, filtered to the taxpayer kind currently selected. */
  readonly fiscalFields = computed<FiscalFieldSpec[]>(() => {
    const kind = this.selectedKind();
    return (this.config()?.fiscalFields ?? []).filter(
      (field) => !field.appliesTo || !kind || field.appliesTo.includes(kind),
    );
  });

  /**
   * What the product can actually do for this market today.
   *
   * The step used to say "{{country}} exige facturación electrónica ({{regime}}). Estos datos
   * forman parte del comprobante, por eso los pedimos ahora" for every country whose law requires
   * e-invoicing — including twelve with no adapter behind them. That is a promise the product
   * cannot keep, made to somebody who is about to pay. Now the notice distinguishes the two cases.
   */
  readonly invoicingSupported = computed(() => this.config()?.marketStatus === 'available');

  /**
   * The label, example and pattern for the identifier THIS taxpayer actually files under.
   *
   * A country that issues a different document to a natural person publishes it as
   * `individualDocument` — SSN/ITIN in the United States, Cédula in the Dominican Republic. The
   * form ignored that field entirely: a US sole proprietor was shown "EIN", the placeholder
   * `12-3456789`, and the EIN pattern, so typing a real SSN as `123-45-6789` was rejected by the
   * client even though the server validates it correctly for that taxpayer kind.
   */
  private readonly documentSpec = computed(() => {
    const config = this.config();
    if (!config) return null;
    const individual = this.selectedKind() === 'individual' ? config.individualDocument : null;
    return individual
      ? { label: individual.label, example: '', pattern: individual.pattern }
      : { label: config.taxIdLabel, example: config.taxIdExample, pattern: config.taxIdPattern };
  });

  /**
   * The format the identifier is checked against, said plainly (QA A-12).
   *
   * Derived from the country's own example: a numeric identifier is described by its digit count
   * and mask — an EIN reads "9 digits, in the format XX-XXXXXXX" — and an alphanumeric one (an
   * RFC) by its example. Whether a check digit is also verified is a separate, server-declared
   * fact (`taxIdHasCheckDigit`), appended only when true.
   */
  readonly taxIdHint = computed<{ key: string; params: Record<string, unknown> } | null>(() => {
    const example = this.documentSpec()?.example || '';
    if (!example) return null;
    const label = this.taxIdLabel();
    if (/^[\d\s.\-/]+$/.test(example)) {
      const digits = example.replace(/\D/g, '').length;
      const mask = example.replace(/\d/g, 'X');
      return { key: 'auth.step_configuration.tax_id_format_digits', params: { label, digits, mask } };
    }
    return { key: 'auth.step_configuration.tax_id_format_example', params: { label, example } };
  });

  // Generic labels for the instant before the country's own arrive — never one country's words
  // (they were Spanish «Provincia» and «Código postal» for every market).
  readonly taxIdLabel = computed(() => this.documentSpec()?.label ?? this.translate.instant('auth.step_configuration.tax_id_generic'));
  readonly taxIdPlaceholder = computed(() => this.documentSpec()?.example ?? '');
  /** The shape the client validates against, following the taxpayer kind. */
  readonly taxIdPattern = computed(() => this.documentSpec()?.pattern ?? null);
  readonly divisionLabel = computed(() => {
    const address = this.address();
    return address ? this.lineLabel(address.division) : this.translate.instant('fiscal.labels.region');
  });
  /** The market's name for the locality line (a Chilean address's comuna, a Brazilian município), or the city's. */
  readonly localityLabel = computed(() => {
    const address = this.address();
    return address ? this.lineLabel(address.locality) : this.translate.instant('auth.step_configuration.city');
  });
  readonly postalCodeLabel = computed(() => {
    const address = this.address();
    return address ? this.lineLabel(address.postalCode) : this.translate.instant('fiscal.labels.postal_code');
  });
  readonly postalCodeRequired = computed(() => this.address()?.postalCode.requiredOfCompany ?? false);

  /**
   * What the country's e-invoicing regime demands, shown so the tenant understands why the fiscal
   * address is being asked for rather than experiencing it as bureaucracy.
   */
  readonly invoicingNotice = computed(() => {
    const invoicing = this.config()?.electronicInvoicing;
    return invoicing?.required ? invoicing.regime : null;
  });

  constructor() {
    this.countryService.getSupportedCountries().subscribe({
      next: (countries) => {
        this.countries.set(countries);
        this.countriesFailed.set(false);
      },
      // No hardcoded fallback list. Offering a country the server cannot provision is the exact
      // failure this replaces; an honest error is better than a signup that cannot complete.
      error: () => this.countriesFailed.set(true),
    });
  }

  /** The taxpayer kind currently chosen, read reactively so the field list follows it. */
  private readonly kindSignal = signal<TaxpayerKind | undefined>('company');
  readonly selectedKind = this.kindSignal.asReadonly();

  onTaxpayerKindChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value as TaxpayerKind;
    this.kindSignal.set(value);
    this.taxpayerKindChanged.emit();
  }

  /** Options of one select, filtered to the taxpayer kind and, for a place, to the division chosen. */
  optionsFor(field: FiscalFieldSpec) {
    return fiscalOptionsFor(field, this.selectedKind(), this.group.get('state')?.value as string | null);
  }

  /** The dynamic fiscal-field group, for the template's `formGroupName`. */
  get fiscalProfileGroup(): FormGroup {
    return this.group.get('fiscalProfile') as FormGroup;
  }

  errorForFiscalField(key: string): string {
    const control = this.fiscalProfileGroup?.get(key);
    if (!control?.touched || !control.errors) return '';
    if (control.errors['required']) return 'register.errors.required';
    return 'register.errors.invalid_format';
  }

  onCountryChange(event: Event) {
    const countryCode = (event.target as HTMLSelectElement).value;
    this.countryService.getCountryConfig(countryCode).subscribe({ error: () => undefined });

    // Keep the URL in step with the selection, so a reload preserves it.
    // URL shape: /:lang/:country/auth/register
    const segments = this.router.url.split('/');
    if (segments.length > 2) {
      segments[2] = countryCode.toLowerCase();
      this.router.navigateByUrl(segments.join('/'));
    }
  }

  errorFor(controlName: string): string {
    const control = this.group.get(controlName);
    if (!control?.touched || !control.errors) return '';
    if (control.errors['required']) return 'register.errors.required';
    if (control.errors['maxlength']) return 'register.errors.too_long';
    if (control.errors['pattern']) return 'register.errors.invalid_format';
    return 'register.errors.invalid_format';
  }

  /** Kept for the template's tax-id field, which has a country-specific hint. */
  getTaxIdError(): string {
    const control = this.group.get('taxId');
    if (control?.touched && control.errors?.['pattern']) {
      const config = this.config();
      return this.taxIdPlaceholder() ? 'register.taxid_format' : 'register.errors.invalid_format';
    }
    return this.errorFor('taxId');
  }
}
