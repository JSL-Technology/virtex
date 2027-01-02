import { PERMISSIONS } from '@virtex/shared/types';
import { VxPaymentTermSelectComponent } from '../../../shared/components/payment-term-select';
import { Component, ChangeDetectionStrategy, DestroyRef, inject, OnInit, signal, input, effect, computed } from '@angular/core';
import { Router } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { CustomersService, CreateCustomerDto, UpdateCustomerDto } from '../../../core/api/customers.service';
import { NotificationService } from '../../../core/services/notification';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../shared/components/gestures';
import { CountryNamesService } from '../../../core/i18n/countries';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { TranslateModule, LocaleStore, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { TranslateService } from '@ngx-translate/core';
import { catchError, of, startWith } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { formPayload } from '../../../shared/utils/form-payload.util';
import { phoneLikeValidator } from '../../../shared/validators/phone-like.validator';
import {
  IdentityDocumentsService,
  IdentityDocumentTypeOption,
} from '../../../core/api/identity-documents.service';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { AddressModelService } from '../../../core/api/address-model.service';
import { type AddressLines, addressLineLabel, addressModelsOf, bindAddressLines, structuredAddressControls } from '../../../shared/components/address-lines';
import { AuthService } from '../../../core/services/auth';
import { PriceListsService } from '../../masters/data/price-lists.service';
import { PriceList } from '../../../core/models/price-list.model';
import type { TaxpayerKind } from '../../../core/services/country.service';
import {
  VxFiscalFieldsComponent,
  answeredFiscalFields,
  buyerFieldsBinding,
  fiscalFieldOfPack,
  syncFiscalFieldControls,
} from '../../../shared/components/fiscal-fields';

@Component({
  selector: 'app-customer-form-page',
  imports: [
    VxNumberInputDirective,
    ReactiveFormsModule,
    TranslateModule,
    DraftShellComponent,
    ...VX_FORM_A11Y,
    VxPaymentTermSelectComponent,
    VxFiscalFieldsComponent,
  ],
  templateUrl: './customer-form.page.html',
  styleUrls: ['./customer-form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomerFormPage implements OnInit {
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  id = input<string>();

  /**
   * The fiscal classifications a customer can hold, in the order they are met.
   *
   * Kept as a plain list rather than pulled from a lookup endpoint: these are the categories every
   * withholding regime in the product is written against, so a value the server does not know
   * would silently withhold nothing.
   */
  /**
   * The identifiers this tenant's country issues, from the catalogue.
   *
   * The form used to have a single free-text `taxId` with no type beside it, so a Dominican RNC
   * and a Dominican cédula were indistinguishable in the same column and the label had to read
   * "RNC / Cédula" — one input named after the two things it was doing.
   */
  protected readonly documentTypes = signal<IdentityDocumentTypeOption[]>([]);

  protected readonly taxpayerTypes = [
    { value: 'INDIVIDUAL', labelKey: 'contacts.customer_form.individual' },
    { value: 'COMPANY', labelKey: 'contacts.customer_form.company' },
    {
      value: 'WITHHOLDING_AGENT',
      labelKey: 'contacts.customer_form.designated_withholding_agent',
    },
    { value: 'GOVERNMENT', labelKey: 'contacts.customer_form.government_body' },
    { value: 'FOREIGN', labelKey: 'contacts.customer_form.customer_abroad' },
  ] as const;

  private fb = inject(FormBuilder);
  private router = inject(Router);
  private customersService = inject(CustomersService);
  private notificationService = inject(NotificationService);
  private readonly countryNames = inject(CountryNamesService);
  private readonly identityDocuments = inject(IdentityDocumentsService);
  private readonly locale = inject(LocaleStore);
  private readonly translate = inject(TranslateService);

  /** Every country, in the reader's language. See `CountryNamesService`. */
  protected readonly countries = this.countryNames.options;

  // ── The company's market (its country pack, QA C-06) ───────────────────────

  private readonly countryPack = inject(CountryPackService);
  private readonly addressModels = inject(AddressModelService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  private readonly priceListsApi = inject(PriceListsService);

  /**
   * The price list the customer buys at (FAC-PL-01). Shown to whoever may read the lists, editable
   * only by whoever may edit them: assigning the wholesale list is a discount decision, and the
   * server refuses it without `price_lists:edit` too.
   */
  protected readonly canViewPriceLists = this.auth.hasPermissions([PERMISSIONS.PRICE_LISTS_VIEW]);
  protected readonly canAssignPriceList = this.auth.hasPermissions([PERMISSIONS.PRICE_LISTS_EDIT]);
  protected readonly priceLists = signal<Pick<PriceList, 'id' | 'name' | 'currency' | 'status' | 'isDefault'>[]>([]);

  /**
   * Whether the taxpayer classification means anything here. It decides what a customer withholds
   * at source; in a market with no withholding (the United States) the field asked a US company
   * about a «Designated withholding agent» and is not shown.
   */
  protected readonly withholdingApplies = this.countryPack.withholding;

  /** Asked only where the market has regimes of their own for a customer to be under. */
  protected readonly taxRegimes = this.countryPack.partyTaxRegimes;

  /**
   * What the company's authority has every document state about its buyer, beyond its name,
   * document and address (L-8b3b): AFIP's receiver VAT condition, which decides whether a factura
   * is an A or a B, asked of every customer — a buyer abroad answers «Cliente del Exterior» — and
   * the SII's giro, required of a buyer that states a RUT (L-8b3c). Drawn by the one fiscal-fields
   * component.
   */
  private readonly buyerFieldsOfMarket = computed(() => this.countryPack.buyerFiscalFields().map(fiscalFieldOfPack));

  /**
   * The kind of person the customer is, for the fields and codes asked of one kind only: the one the
   * form asks where the document is issued to both, else the one the document is issued to.
   */
  protected readonly buyerKind = signal<TaxpayerKind | null>(null);

  /** Whether the customer states a tax ID: a field required only of an identified buyer binds it then. */
  private readonly identified = signal(false);

  /**
   * The customer's answers as the form holds them, for a field that follows another (`dependsOn`):
   * what it answered on record until the form is edited, then each change.
   */
  private readonly fiscalAnswers = signal<Readonly<Record<string, unknown>>>({});

  protected readonly buyerFields = computed(() =>
    buyerFieldsBinding(this.buyerFieldsOfMarket(), {
      kind: this.buyerKind(),
      identified: this.identified(),
      answers: this.fiscalAnswers(),
    }),
  );

  /** The customer's answers, one control per field of `buyerFields`, built by `syncFiscalFieldControls`. */
  readonly fiscalProfileGroup: FormGroup = inject(FormBuilder).group({});

  /** What an existing customer answered, kept until the fields it answers are known. */
  private readonly answeredOnRecord = signal<Readonly<Record<string, string | string[]>>>({});

  /** The customer's country as the form holds it, to offer that country's states. */
  private readonly customerCountry = signal('');

  /**
   * The address lines of the CUSTOMER's country (F-53a), not the company's: a Dominican company's
   * customer in São Paulo states its UF, its município from the IBGE's catalogue and its bairro,
   * because that is how the server stores a Brazilian address. They used to follow the company's
   * own market alone, so a customer anywhere else was offered a free-text state and city the server
   * then refused. Bound in `ngOnInit`, with the form.
   */
  protected readonly lines = signal<AddressLines | null>(null);
  private readonly addressModel = computed(() => this.lines()?.model() ?? null);

  /**
   * The first-level divisions to pick from, where the customer's country codes them. US sales tax
   * is determined from the buyer's state CODE, so a typed «Texas» would leave the invoice unable to
   * find the rate; the list stores «TX».
   */
  protected readonly divisions = computed(() => this.addressModel()?.divisions ?? []);

  /** The parts of the street line the customer's country states apart (Brazil's número, complemento, bairro). */
  protected readonly parts = computed(() => this.addressModel()?.parts ?? []);

  /** The locality is the authority's, chosen within the division (the IBGE's município). */
  protected readonly localityCoded = computed(() => this.addressModel()?.locality.coded ?? false);

  /**
   * What the locality line is called in the customer's country: a Chilean buyer's comuna, which the
   * SII requires on a factura (`CmnaRecep`); the city's own name until the model arrives.
   */
  protected readonly localityLabel = computed(() => {
    const locality = this.addressModel()?.locality;
    return locality ? this.lineLabel(locality) : this.translate.instant('contacts.customer_form.city');
  });

  /** What the division is called in the customer's country: State, Provincia, UF. */
  protected readonly divisionLabel = computed(() => {
    const division = this.addressModel()?.division;
    return division ? this.lineLabel(division) : this.translate.instant('contacts.customer_form.state_province');
  });

  /** A line's name in the reader's language, or the authority's own word (CEP, ZIP code). */
  protected lineLabel(name: { label: string; labelKey: string | null }): string {
    return addressLineLabel(name, (key) => this.translate.instant(key));
  }

  /** Placeholders in the company's own market's shapes — never another country's examples. */
  protected readonly examples = computed(() => {
    const pack = this.countryPack.pack();
    return pack && pack.countryCode === this.customerCountry() ? pack.examples : null;
  });


  /** Qué falta antes de guardar. Se llena al pulsar, no mientras se teclea el primer campo. */
  readonly problems = signal<DraftProblem[]>([]);

  customerForm!: FormGroup;
  isEditMode = signal(false);
  isLoading = signal(true);

  constructor() {
    this.fiscalProfileGroup.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((answers: Record<string, unknown>) => this.fiscalAnswers.set(answers));
    // The controls follow the fields: a field the pack adds gets one, a field of the other kind of
    // person loses it. An existing customer's answers land in them once both are known.
    effect(() => {
      const fields = this.buyerFields();
      const kind = this.buyerKind();
      const onRecord = this.answeredOnRecord();
      syncFiscalFieldControls(this.fiscalProfileGroup, fields, this.fb, { kind });
      for (const field of fields) {
        const control = this.fiscalProfileGroup.get(field.key);
        const answer = onRecord[field.key];
        if (control && answer !== undefined && (control.value === '' || (Array.isArray(control.value) && !control.value.length))) {
          control.setValue(field.multiple && typeof answer === 'string' ? answer.split(',') : answer, { emitEvent: false });
        }
      }
    });
    effect(() => {
      const idValue = this.id();
      if (idValue) {
        this.isEditMode.set(true);
        this.loadCustomerData(idValue);
      } else {
        this.isEditMode.set(false);
        this.isLoading.set(false);
      }
    });
  }

  ngOnInit(): void {
    this.customerForm = this.fb.group({
      companyName: ['', Validators.required],
      contactPerson: [''],
      //  Optional, matching the supplier form and the server. Still validated AS an email when
      //  one is given: an optional field is not an unchecked one.
      email: ['', [Validators.email]],
      phone: ['', [phoneLikeValidator]],
      taxId: [''],
      // Which identifier `taxId` holds. Filled from the catalogue's default for this tenant's
      // country once the list arrives; there is no literal default, because the only literal that
      // would fit every market is the wrong one.
      identityDocumentTypeCode: [''],
      // The buyer's fiscal classification, which decides what they withhold at source. Left blank
      // the server withholds nothing automatically, which is the safe default: the classification
      // is assigned by the tax authority and is not derivable from anything else on this form.
      taxpayerType: [''],
      // A company or a natural person, asked when the document is issued to both (L-8b2): an RNC or
      // a passport says it, a NIT or a RUC does not, and the e-invoice states it.
      taxpayerKind: [''],
      taxRegime: [''],
      address: [''],
      city: [''],
      stateOrProvince: [''],
      postalCode: [''],
      // The lines the customer's country adds, shaped by its model (`bindAddressLines`).
      ...structuredAddressControls(),
      // The TENANT's country, not `'DO'`. A Chilean tenant's customers are Chilean by default, and
      // this field decides which registry a tax id is checked against — so a hardcoded default here
      // is a wrong validation, not a cosmetic one.
      country: [this.locale.tenantContext()?.countryCode ?? '', Validators.required],
      //  Los términos de pago: uno para imprimir, otro para calcular. El campo de texto existía en
      //  la base de datos desde el principio y nadie lo leía —una cadena no se le suma a una
      //  fecha—, así que toda factura nacía venciendo el mismo día en que se emitía.
      paymentTermId: [null as string | null],
      priceListId: [{ value: '', disabled: !this.canAssignPriceList }],
      //  Si los recordatorios automáticos de la empresa le llegan. Un organismo público que paga en
      //  su calendario, o una cuenta que lleva una persona: se le saca del calendario y se le
      //  recuerda a mano.
      automaticReminders: [true],
      fiscalProfile: this.fiscalProfileGroup,
    });
    if (this.canViewPriceLists) {
      this.priceListsApi.getPriceLists().pipe(catchError(() => of([] as PriceList[]))).subscribe((lists) =>
        this.priceLists.set(lists.map(({ id, name, currency, status, isDefault }) => ({ id, name, currency, status, isDefault }))),
      );
    }

    this.customerCountry.set((this.customerForm.get('country')?.value ?? '').toUpperCase());
    this.customerForm
      .get('country')
      ?.valueChanges.subscribe((country: string) => this.customerCountry.set((country ?? '').toUpperCase()));
    const countryControl = this.customerForm.get('country');
    this.lines.set(bindAddressLines({
      group: this.customerForm,
      // A customer's address may leave any line out; the server judges what it states.
      holder: 'party',
      division: 'stateOrProvince',
      models: addressModelsOf(
        countryControl ? countryControl.valueChanges.pipe(startWith(countryControl.value as string)) : of(null),
        this.addressModels,
      ),
      service: this.addressModels,
      destroyRef: this.destroyRef,
    }));

    this.identityDocuments
      .list({ appliesTo: 'both', usedFor: 'invoicing' })
      .pipe(catchError(() => of([] as IdentityDocumentTypeOption[])))
      .subscribe((types) => this.applyDocumentTypes(types));

    // The tax-id shape check follows the selected document type — an RNC and a cédula are not the
    // same shape — so it is re-applied whenever the type changes.
    this.customerForm
      .get('identityDocumentTypeCode')
      ?.valueChanges.subscribe(() => {
        this.syncTaxIdValidators();
        this.syncBuyerKind();
      });
    this.customerForm.get('taxpayerKind')?.valueChanges.subscribe(() => this.syncBuyerKind());
    this.identified.set(!!(this.customerForm.get('taxId')?.value as string | null)?.trim());
    this.customerForm
      .get('taxId')
      ?.valueChanges.subscribe((taxId: string | null) => this.identified.set(!!taxId?.trim()));
  }

  /** The kind the customer is, as `buyerKind` reads it from the document and the form. */
  private syncBuyerKind(): void {
    const selected = this.customerForm?.get('identityDocumentTypeCode')?.value as string | undefined;
    const issuedTo = this.documentTypes().find((type) => type.code === selected)?.appliesTo;
    const stated = this.customerForm?.get('taxpayerKind')?.value as TaxpayerKind | '' | undefined;
    this.buyerKind.set(issuedTo === 'company' || issuedTo === 'individual' ? issuedTo : stated || null);
  }

  /**
   * Adopt the catalogue, preselecting the country's default only when nothing is chosen yet.
   *
   * Never on an existing customer that already has a type: silently rewriting it on render is a
   * data change disguised as a display.
   */
  private applyDocumentTypes(types: IdentityDocumentTypeOption[]): void {
    this.documentTypes.set(types);
    const control = this.customerForm?.get('identityDocumentTypeCode');
    if (control && !control.value) {
      const preset = types.find((type) => type.isDefault) ?? types[0];
      if (preset) control.setValue(preset.code, { emitEvent: false });
    }
    // Whether the type was just preset or arrived with an existing customer, the tax-id field's
    // shape check follows it, and so does the kind of person the fiscal fields are asked of.
    this.syncTaxIdValidators();
    this.syncBuyerKind();
  }

  /**
   * Apply the selected document's shape to the tax-id field for immediate feedback (B-01).
   *
   * `pattern` travels from the catalogue precisely so a mistyped RNC or CUIT is caught as the user
   * types rather than at submit; it was published and never consumed. The check digit stays the
   * server's. The field itself is NOT made required: a walk-in consumer has no tax id, and the
   * buyer-tax-id rule is enforced per fiscal document type at invoice time, not here.
   */
  private syncTaxIdValidators(): void {
    const taxId = this.customerForm?.get('taxId');
    if (!taxId) return;
    const selected = this.customerForm?.get('identityDocumentTypeCode')?.value as string | undefined;
    const type = this.documentTypes().find((option) => option.code === selected);
    taxId.setValidators(type ? [Validators.pattern(new RegExp(type.pattern))] : []);
    taxId.updateValueAndValidity({ emitEvent: false });
  }

  /**
   * What to call a document on screen.
   *
   * `labelVerbatim` wins where the catalogue sets it: "CUIT" and "CNPJ" are the words printed on
   * the paper the user is copying from, and translating them makes them harder to find.
   */
  protected documentLabel(type: IdentityDocumentTypeOption): string {
    return this.identityDocuments.label(type, (key) => this.translate.instant(key));
  }

  /**
   * Whether to ask if the customer is a company or a natural person: only when the selected
   * document is issued to both. One issued to one kind answers by itself, and the server refuses a
   * two-kind document with no answer (L-8b2).
   */
  protected asksTaxpayerKind(): boolean {
    const selected = this.customerForm?.get('identityDocumentTypeCode')?.value as string | undefined;
    return this.documentTypes().find((type) => type.code === selected)?.appliesTo === 'both';
  }

  /** The example for the selected document, so the placeholder shows that country's shape. */
  protected documentExample(): string {
    const selected = this.customerForm?.get('identityDocumentTypeCode')?.value as string | undefined;
    return this.documentTypes().find((type) => type.code === selected)?.example ?? '';
  }

  loadCustomerData(id: string): void {
    this.isLoading.set(true);
    this.customersService.getCustomerById(id).subscribe({
      next: (customer) => {
        const { fiscalProfile, ...fields } = customer;
        this.customerForm.patchValue({ ...fields, priceListId: customer.priceListId ?? '' });
        this.answeredOnRecord.set(fiscalProfile ?? {});
        this.fiscalAnswers.set(fiscalProfile ?? {});
        this.syncBuyerKind();
        this.isLoading.set(false);
      },
      error: () => {
        this.notificationService.showError('contacts.customer_form.customer_could_not_loaded');
        this.router.navigate(['/contacts/customers']);
      },
    });
  }

  cancel(): void {
    void this.router.navigate(['/contacts/customers']);
  }

  saveCustomer(): void {
    if (this.customerForm.invalid) {
      this.customerForm.markAllAsTouched();
      this.problems.set(
        draftProblems(this.customerForm, {
          companyName: 'contacts.customer_form.company_name',
          contactPerson: 'contacts.customer_form.contact_person',
          taxId: 'contacts.customer_form.tax_id',
          taxpayerType: 'contacts.customer_form.taxpayer_type',
          taxRegime: 'contacts.party_tax_regime.label',
          email: 'contacts.customer_form.email',
          phone: 'contacts.customer_form.phone',
          address: 'contacts.customer_form.address_line',
          city: 'contacts.customer_form.city',
          stateOrProvince: 'contacts.customer_form.state_province',
          postalCode: 'contacts.customer_form.postal_code',
          // The lines the customer's country adds, named as its model names them.
          ...Object.fromEntries(this.parts().map((part) => [part.field, part.labelKey ?? part.label])),
          localityCode: this.addressModel()?.locality.labelKey ?? 'addresses.lines.locality_code',
          country: 'contacts.customer_form.country',
          paymentTermId: 'payment_terms.selector.label',
          // A fiscal field the authority requires, named as the form draws it.
          ...Object.fromEntries(this.buyerFields().map((field) => [field.key, field.labelKey ?? field.label])),
        }),
      );
      return;
    }

    this.problems.set([]);

    this.isLoading.set(true);
    const { taxpayerType, taxpayerKind, taxRegime, priceListId, fiscalProfile, ...rest } = this.customerForm.getRawValue();

    // "Sin clasificar" is the select's empty option, and the field help tells the user to leave it
    // there when they do not know the classification. It was sent as the empty string, which
    // `@IsEnum(TaxpayerType)` rejects — `@IsOptional()` only forgives null and undefined — so the
    // DEFAULT state of the form could not be saved at all: every customer created without touching
    // this select came back `400 taxpayerType does not accept that value`. Null is the value that
    // means "unclassified" in the column, and the one the validator lets through.
    const formValue = {
      ...formPayload(
      {
        ...rest,
        taxpayerType: taxpayerType || null,
        // Only what the form asked: a kind left in the hidden select from a document issued to
        // both would contradict the document now chosen, which says the kind by itself.
        taxpayerKind: (this.asksTaxpayerKind() && taxpayerKind) || null,
        taxRegime: taxRegime || null,
        // Sent only by whoever may assign it; otherwise the field is not part of the request at all.
        ...(this.canAssignPriceList ? { priceListId: priceListId || null } : {}),
        //  Vacío no es «al contado»: es «la condición predeterminada de la empresa» (ARQ-11).
        paymentTermId: rest.paymentTermId || null,
      },
      //  Al crear, un campo en blanco no se envía; al editar se envía `null` para poder vaciarlo.
      //  Mandar `""` era lo que hacía imposible dar de alta un cliente (QA C-04): la API lo leía
      //  como un correo y un tipo de documento inválidos.
      this.id() ? 'update' : 'create',
      ),
      // The whole answer, as the server keeps it: never cleaned by `formPayload`, whose blanks mean
      // «leave it» on create — an unanswered field here means «not answered», and is left out.
      fiscalProfile: answeredFiscalFields(fiscalProfile),
    };

    const customerId = this.id();
    const operation = customerId
      ? this.customersService.updateCustomer(customerId, formValue as UpdateCustomerDto)
      : this.customersService.createCustomer(formValue as CreateCustomerDto);

    operation.subscribe({
      next: () => {
        this.notificationService.showSuccess(this.isEditMode() ? 'contacts.customer_form.customer_updated' : 'contacts.customer_form.customer_created');
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/contacts/customers']).then(() => this.tab?.close());
      },
      error: (err) => {
        // The server says exactly what it refused, in the reader's language (duplicate tax id,
        // invalid document, a field too long). `showHttpError` shows that reason and falls back to
        // the operation's own sentence only when there is nothing more precise to say.
        this.notificationService.showHttpError(
          err,
          this.isEditMode()
            ? 'contacts.customer_form.error_updating_customer'
            : 'contacts.customer_form.error_creating_customer',
        );
        this.isLoading.set(false);
      },
    });
  }
}
