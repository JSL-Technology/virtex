import { SettingsChanges, SettingsSaveBarComponent, SettingsShellService } from '../shell';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { catchError, map, of } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { CountryConfig, CountryService } from '../../../core/services/country.service';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, Lock } from 'lucide-angular';
import { OrganizationProfile, OrganizationService } from '../../../shared/service/organization.service';
import { NotificationService } from '../../../core/services/notification';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { CountryNamesService } from '../../../core/i18n/countries';
import { CountryFlagComponent } from '../../../shared/components/country-flag/country-flag.component';
import { exampleNationalNumber } from '../../../shared/utils/phone.util';
import { formatTaxId } from '../../../shared/utils/tax-id-format';
import { TaxpayerKind } from '../../../core/services/country.service';
import { VxFiscalFieldsComponent, answeredFiscalFields, fiscalFieldsFor, fiscalOptionsFor, syncFiscalFieldControls } from '../../../shared/components/fiscal-fields';
import { AddressModelService } from '../../../core/api/address-model.service';
import { type AddressLines, addressLineLabel, bindAddressLines, structuredAddressControls } from '../../../shared/components/address-lines';

/** The industries signup offers, by stored code. The same list, so the profile can show the answer. */
const INDUSTRIES = ['TECHNOLOGY', 'RETAIL', 'MANUFACTURING', 'SERVICES', 'HEALTHCARE', 'CONSTRUCTION', 'OTHER'] as const;

/** Optional text fields: an emptied field is sent as `null`, which the API stores as "not set". */
const OPTIONAL_FIELDS = [
  'industry', 'address', 'addressNumber', 'addressComplement', 'addressDistrict', 'city', 'localityCode', 'state', 'postalCode', 'phone', 'website',
] as const;

/**
 * Settings › Company profile.
 *
 * ## What signup collected, shown (QA A-02)
 *
 * A tenant typed its address, city, state, postal code and industry at signup and found them empty
 * here, with "Country" as a mandatory free-text box. The data had been saved all along: the API
 * answered this screen with the company HEADER, which carries none of it. It now answers with the
 * profile, and this form has a field for each of those values.
 *
 * ## The country decides the rest of the form
 *
 * Country is a select of every country, named by `Intl.DisplayNames` in the reader's language —
 * and LOCKED, with the reason, once the company's fiscal pack (chart of accounts, taxes, document
 * sequences) has been provisioned for it: the server refuses the change, so offering it was a
 * trap. The country's configuration then supplies the labels and the examples: the tax id's name
 * and format (a US EIN shows as `12-9007988`, not the stored `129007988`), the first-level
 * division's name and its catalogue, the postal code's name, and an example phone number of that
 * country. Nothing on this form assumes one market — it used to suggest «Santo Domingo» and «+1
 * (809)» to a company in Texas.
 */
@Component({
  selector: 'app-company-profile-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, LucideAngularModule, TranslateModule, CountryFlagComponent, SettingsSaveBarComponent, VxFiscalFieldsComponent, ...VX_FORM_A11Y],
  templateUrl: './company-profile.page.html',
  styleUrls: ['./company-profile.page.scss']
})
export class CompanyProfilePage implements OnInit {
  private fb = inject(FormBuilder);
  private organizationService = inject(OrganizationService);
  private notificationService = inject(NotificationService);
  private readonly countryService = inject(CountryService);
  private readonly countryNames = inject(CountryNamesService);
  private readonly translate = inject(TranslateService);
  private readonly addressModels = inject(AddressModelService);

  protected readonly LockIcon = Lock;
  protected readonly industries = INDUSTRIES;

  profileForm!: FormGroup;
  isLoading = false;

  private readonly shell = inject(SettingsShellService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  /** The form holds edits nobody saved. A signal, so the shell can ask before they are lost. */
  protected readonly dirty = signal(false);
  protected readonly saving = signal(false);
  /** Whether the person may change the profile (it takes `settings:edit_company`). */
  protected readonly canEdit = computed(() => this.shell?.canEdit() ?? true);
  /**
   * Why the profile cannot be saved yet — a required field left empty, named — instead of a grey
   * button: editing the website of a company whose tax id was never filled in did nothing, silently.
   */
  protected readonly blocked = signal<{ key: string; params: Record<string, unknown> } | null>(null);
  private readonly changes: SettingsChanges = {
    dirty: this.dirty,
    save: () => this.saveAsync(),
    discard: () => this.loadCompanyData(),
  };


  /** The selected country's configuration, or null while loading / for a country with none. */
  readonly config = signal<CountryConfig | null>(null);
  private readonly configs = new Map<string, CountryConfig | null>();

  /** Every country, in the reader's language. */
  readonly countryOptions = this.countryNames.options;

  readonly selectedCountry = signal<string>('');
  readonly countryName = computed(() => this.countryNames.nameOf(this.selectedCountry()));

  /** The country's name for its fiscal identifier — EIN, RFC, RNC — when it is known. */
  readonly taxIdLabel = computed(() => this.config()?.taxIdLabel ?? '');
  readonly taxIdExample = computed(() => this.config()?.taxIdExample ?? '');
  readonly divisions = computed(() => this.config()?.address.divisions ?? null);
  private readonly addressModel = computed(() => this.config()?.address ?? null);
  // The lines' names in the reader's language, or the authority's own word (CEP, ZIP code); the
  // form's generic words until the country's model arrives.
  readonly divisionLabel = computed(() => this.lineLabel(this.addressModel()?.division));
  /** The market's name for the locality line: a Chilean company's comuna, a Brazilian one's município. */
  readonly localityLabel = computed(() => this.lineLabel(this.addressModel()?.locality));
  readonly postalCodeLabel = computed(() => this.lineLabel(this.addressModel()?.postalCode));
  /** The parts of the street line the country's documents state apart (Brazil's número, complemento, bairro). */
  readonly parts = computed(() => this.addressModel()?.parts ?? []);
  /** The locality is the authority's, chosen within the division (the IBGE's município). */
  readonly localityCoded = computed(() => this.addressModel()?.locality.coded ?? false);
  /** The address lines bound to the country's model (F-53a): the controls follow it, the localities load by division. */
  protected lines: AddressLines | null = null;
  private readonly config$ = toObservable(this.config);
  readonly phoneExample = computed(() => exampleNationalNumber(this.selectedCountry()));

  /**
   * What the company's tax authority requires of it (`CountryConfig.fiscalFields`), editable here:
   * collected at signup and then fixed, so a company whose answer changed — or that signed up
   * before a field was asked — could never give it, and the documents that declare it could not be
   * issued (audit 2026-12-13, F-06).
   */
  readonly taxpayerKind = signal<TaxpayerKind | null>(null);
  readonly fiscalFields = computed(() => fiscalFieldsFor(this.config()?.fiscalFields ?? [], this.taxpayerKind()));
  /** The stored answers, kept until the country's fields are known and their controls exist. */
  private storedFiscalProfile: Record<string, string | string[]> = {};
  /**
   * The division of the address being edited. Some answers are places within it (a Dominican
   * municipality within its province): only those of this division are offered, and moving the
   * address clears one of another, as the server would refuse it.
   */
  readonly division = signal<string | null>(null);

  get fiscalProfileGroup(): FormGroup {
    return this.profileForm.get('fiscalProfile') as FormGroup;
  }

  ngOnInit(): void {
    this.profileForm = this.fb.group({
      legalName: ['', Validators.required],
      industry: [''],
      taxId: ['', Validators.required],
      // A juridical or a natural person: the server checks the tax id under this kind's scheme, and
      // the regimes the authority offers depend on it. Required beside an identifier.
      taxpayerKind: ['', Validators.required],
      address: [''],
      city: [''],
      state: [''],
      postalCode: [''],
      // The lines the country's model adds, shaped by it: the company's own address states what
      // its documents' issuer must (`bindAddressLines`, holder 'company').
      ...structuredAddressControls(),
      // Shown, never edited: the company's books were provisioned for its market, and the profile
      // edit does not take a country. Disabled, so it never travels.
      country: [{ value: '', disabled: true }],
      // Not required: signup does not ask for a company phone, so requiring it here made the
      // profile impossible to save without inventing one.
      phone: [''],
      website: [''],
      fiscalProfile: this.fb.group({}),
    });

    this.profileForm.get('country')?.valueChanges.subscribe((country: string) => this.onCountryChanged(country));
    this.profileForm
      .get('taxpayerKind')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((kind: string | null) => {
        this.taxpayerKind.set(kind === 'company' || kind === 'individual' ? kind : null);
        this.syncFiscalProfile();
        // The answers go with the new kind, as they now stand: the server judges them under it, and
        // a regime of the other kind is not one this kind may declare.
        if (this.profileForm.get('taxpayerKind')?.dirty) this.fiscalProfileGroup.markAsDirty();
      });
    this.profileForm
      .get('state')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((state: string | null) => {
        this.division.set(state || null);
        this.syncFiscalProfile();
        // A province the person chose goes with the answers as they now stand: the server checks
        // them against it, and a municipality cleared here but not sent would be refused there.
        if (this.profileForm.get('state')?.dirty) this.fiscalProfileGroup.markAsDirty();
      });
    this.profileForm.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.refreshState());
    this.lines = bindAddressLines({
      group: this.profileForm,
      holder: 'company',
      models: this.config$.pipe(map((config) => config?.address ?? null)),
      service: this.addressModels,
      destroyRef: this.destroyRef,
      applied: () => this.refreshState(),
    });

    if (this.shell) {
      this.shell.register(this.changes);
      this.destroyRef.onDestroy(() => this.shell?.unregister(this.changes));
    }
    this.loadCompanyData();
  }

  /** Dirty, and if it cannot be saved, why. */
  private refreshState(): void {
    this.dirty.set(this.profileForm.dirty);
    const missing = Object.entries(this.profileForm.controls).find(([, control]) => control.enabled && control.invalid);
    // A fiscal field is named by its own label, not by the group's.
    const fiscal = missing?.[0] === 'fiscalProfile'
      ? Object.entries(this.fiscalProfileGroup.controls).find(([, control]) => control.enabled && control.invalid)?.[0]
      : undefined;
    const name = fiscal ? `fiscal-${fiscal}` : missing?.[0];
    this.blocked.set(name ? { key: 'settings.company_profile.blocked_by_field', params: { field: this.fieldLabel(name) } } : null);
  }

  /** A line's name in the reader's language, or the authority's own word; '' until the model arrives. */
  protected lineLabel(name: { label: string; labelKey: string | null } | undefined): string {
    return name ? addressLineLabel(name, (key) => this.translate.instant(key)) : '';
  }

  /** The label the form shows for a control, for the message that names it. */
  private fieldLabel(name: string): string {
    // Every required marker goes, not the first: a label may carry more than one asterisk.
    const label = (globalThis.document?.querySelector(`label[for="${name}"]`)?.textContent ?? name).replace(/\*/g, '').trim();
    return label || name;
  }

  saveAsync(): Promise<boolean> {
    return new Promise((resolve) => this.saveProfile(resolve));
  }

  /** Load (once per country) the configuration that labels and validates the form. */
  protected onCountryChanged(countryCode: string | null | undefined): void {
    const country = (countryCode ?? '').trim().toUpperCase();
    this.selectedCountry.set(country);
    if (!country) {
      this.config.set(null);
      return;
    }
    if (this.configs.has(country)) {
      this.applyConfig(this.configs.get(country) ?? null);
      return;
    }
    this.countryService
      .getCountryConfig(country)
      .pipe(catchError(() => of(null)))
      .subscribe((config) => {
        this.configs.set(country, config);
        if (this.selectedCountry() === country) this.applyConfig(config);
      });
  }

  private applyConfig(config: CountryConfig | null): void {
    this.config.set(config);
    this.syncFiscalProfile();
    const taxId = this.profileForm.get('taxId');
    if (config && taxId && !taxId.dirty) {
      // The stored canonical value, written with the country's separators.
      taxId.setValue(formatTaxId(taxId.value, config.taxIdExample), { emitEvent: false });
    }
  }

  loadCompanyData(): void {
    this.isLoading = true;
    this.organizationService.getProfile().subscribe({
      next: (data) => {
        this.taxpayerKind.set(data.taxpayerKind ?? null);
        this.storedFiscalProfile = data.fiscalProfile ?? {};
        this.syncFiscalProfile();
        this.profileForm.patchValue({
          legalName: data.legalName ?? '',
          industry: data.industry ?? '',
          taxId: data.taxId ?? '',
          taxpayerKind: data.taxpayerKind ?? '',
          address: data.address ?? '',
          addressNumber: data.addressNumber ?? '',
          addressComplement: data.addressComplement ?? '',
          addressDistrict: data.addressDistrict ?? '',
          city: data.city ?? '',
          localityCode: data.localityCode ?? '',
          state: data.state ?? '',
          postalCode: data.postalCode ?? '',
          country: (data.country ?? '').toUpperCase(),
          phone: data.phone ?? '',
          website: data.website ?? '',
        });
        if (!this.canEdit()) this.profileForm.disable({ emitEvent: false });
        this.profileForm.markAsPristine();
        this.refreshState();
        this.isLoading = false;
      },
      error: (error) => {
        this.notificationService.showHttpError(error, 'settings.company_profile.error_loading_company_profile');
        this.isLoading = false;
      }
    });
  }

  /**
   * One control per fiscal field of the company's country and kind, holding its stored answer: a
   * multi-valued answer is stored comma-separated and edited as a list.
   */
  private syncFiscalProfile(): void {
    const group = this.fiscalProfileGroup;
    if (!group) return;
    const specs = this.fiscalFields();
    syncFiscalFieldControls(group, specs, this.fb, { kind: this.taxpayerKind(), division: this.division() });
    for (const field of specs) {
      const control = group.get(field.key);
      if (!control || control.dirty) continue;
      const stored = this.storedFiscalProfile[field.key] ?? '';
      const answered = Array.isArray(stored) ? stored : stored.split(',').map((code) => code.trim()).filter(Boolean);
      // A stored answer the list no longer offers is not put back: a municipality of the province
      // the address just left, which the server would refuse.
      const offered = field.type === 'select' ? fiscalOptionsFor(field, this.taxpayerKind(), this.division()).map((option) => option.code) : null;
      const codes = offered ? answered.filter((code) => offered.includes(code)) : answered;
      control.setValue(field.multiple ? codes : codes.join(','), { emitEvent: false });
    }
    if (!this.canEdit()) group.disable({ emitEvent: false });
  }

  /** An industry stored outside the signup list is still shown, as itself. */
  protected industryIsCustom(): boolean {
    const value = this.profileForm.get('industry')?.value as string;
    return !!value && !(INDUSTRIES as readonly string[]).includes(value);
  }

  saveProfile(done: (ok: boolean) => void = () => undefined): void {
    if (!this.canEdit()) return done(false);
    if (!this.profileForm.valid) {
      this.profileForm.markAllAsTouched();
      this.refreshState();
      return done(false);
    }
    this.isLoading = true;
    this.saving.set(true);

    // Only what changed, so an untouched tax id is not re-validated, and a locked country never
    // travels. Emptied optional fields go as `null`: "" is not a URL, and not a value.
    const payload: Partial<OrganizationProfile> = {};
    for (const [name, control] of Object.entries(this.profileForm.controls)) {
      if (!control.dirty || control.disabled) continue;
      // Sent whole: the server replaces the profile and checks every required answer together.
      if (name === 'fiscalProfile') {
        payload.fiscalProfile = answeredFiscalFields((control as FormGroup).getRawValue());
        continue;
      }
      const value = typeof control.value === 'string' ? control.value.trim() : control.value;
      (payload as Record<string, unknown>)[name] =
        (OPTIONAL_FIELDS as readonly string[]).includes(name) && value === '' ? null : value;
    }

    this.organizationService.updateProfile(payload).subscribe({
      next: (data) => {
        this.notificationService.showSuccess('settings.company_profile.profile_updated_successfully');
        if (data?.fiscalProfile) this.storedFiscalProfile = data.fiscalProfile;
        if (data?.taxId !== undefined) {
          this.profileForm.get('taxId')?.setValue(formatTaxId(data.taxId, this.taxIdExample()), { emitEvent: false });
        }
        this.profileForm.markAsPristine();
        this.refreshState();
        this.isLoading = false;
        this.saving.set(false);
        done(true);
      },
      error: (error) => {
        this.notificationService.showHttpError(error, 'settings.company_profile.error_updating_profile');
        this.isLoading = false;
        this.saving.set(false);
        done(false);
      }
    });
  }
}
