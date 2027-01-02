import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { TranslateModule, LocaleStore } from '@virtex/shared/ui-i18n';
import { CustomersService } from '../data/customers.service';
import { Customer } from '../../../core/models/customer.model';
import {
  IdentityDocumentsService,
  IdentityDocumentTypeOption,
} from '../../../core/api/identity-documents.service';
import { CountryNamesService } from '../../../core/i18n/countries';
import { VxDialogComponent } from '../../../shared/components/dialog';
import { VX_SELECT } from '../../../shared/components/select';
import { CountryOption } from '../../../core/i18n/countries';
import { NotificationService } from '../../../core/services/notification';
import { CountryPackService } from '../../../core/api/country-pack.service';
import type { TaxpayerKind } from '../../../core/services/country.service';
import {
  VxFiscalFieldsComponent,
  answeredFiscalFields,
  fiscalFieldOfPack,
  buyerFieldsBinding,
  syncFiscalFieldControls,
} from '../../../shared/components/fiscal-fields';

/**
 * Register a customer without leaving the document being drafted.
 *
 * ## Why this is not the customer form
 *
 * `CustomerFormPage` is a page: it owns a draft gesture, it navigates, and it asks for the twenty
 * fields a customer record eventually holds. Opening it from an invoice means abandoning the
 * invoice. This asks for the four fields the server actually requires to accept a customer — and
 * says so, so nobody mistakes the short form for the whole record.
 *
 * Everything else about the customer is filled in later, from the customer's own screen. The one
 * thing this must not do is create a record the invoice cannot then be issued against, which is
 * why the fiscal identifier is here at all: it is optional to the customer table and mandatory to
 * several kinds of comprobante. For the same reason it asks what the server refuses a customer
 * without: whether a company or a natural person, for a document issued to both (L-8b2), and what
 * the company's authority has every document state about its buyer (L-8b3b) — without them the
 * dialog could only show a refusal it offered no field to answer.
 */
@Component({
  selector: 'app-customer-quick-create',
  standalone: true,
  imports: [ReactiveFormsModule, TranslateModule, VxDialogComponent, VxFiscalFieldsComponent, ...VX_SELECT, ...VX_FORM_A11Y],
  templateUrl: './customer-quick-create.component.html',
  styleUrls: ['./customer-quick-create.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomerQuickCreateComponent implements AfterViewInit {
  /** Turns the API's error contract (`code`, `messageKey`, `params`) into the reader's sentence. */
  private readonly errorText = inject(NotificationService);
  private readonly fb = inject(FormBuilder);
  private readonly customers = inject(CustomersService);
  private readonly identityDocuments = inject(IdentityDocumentsService);
  private readonly countryNames = inject(CountryNamesService);
  private readonly locale = inject(LocaleStore);
  private readonly translate = inject(TranslateService);
  private readonly countryPack = inject(CountryPackService);

  /** What the operator had already typed into the field that opened this. */
  readonly initialName = input('');

  /**
   * The created customer, or `null` when the operator backed out.
   *
   * Both are answers and the caller needs to tell them apart: one fills the field, the other leaves
   * it as it was. Neither may be silence — the field that opened this is waiting.
   */
  readonly resolved = output<Customer | null>();

  protected readonly countries = this.countryNames.options;

  //  Campos de función, no métodos: `vx-select` los recibe como entradas, y un método enlazado en
  //  la plantilla llegaría sin `this`. Declararlos así también los hace estables entre ciclos de
  //  detección, que es lo que evita que la lista se reconstruya en cada uno.
  protected readonly countryName = (country: CountryOption): string => country.name;
  protected readonly countryCode = (country: CountryOption): string => country.code;
  protected readonly documentTypes = signal<IdentityDocumentTypeOption[]>([]);
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);


  /** The customer's answers to its market, one control per field of `buyerFields`. */
  protected readonly fiscalProfileGroup: FormGroup = this.fb.group({});

  protected readonly form = this.fb.group({
    companyName: ['', Validators.required],
    // El país del tenant, no una constante: decide contra qué registro se valida el documento.
    country: [this.locale.tenantContext()?.countryCode ?? '', Validators.required],
    identityDocumentTypeCode: [''],
    taxId: [''],
    taxpayerKind: ['' as TaxpayerKind | ''],
    email: ['', [Validators.email]],
    fiscalProfile: this.fiscalProfileGroup,
  });

  /** The selected document, its number and the kind stated, as signals the fields below follow. */
  private readonly documentCode = signal('');
  private readonly hasTaxId = signal(false);
  private readonly statedKind = signal<TaxpayerKind | ''>('');

  /** Whether a company or a natural person is asked: of a number whose document is issued to both. */
  protected readonly asksTaxpayerKind = computed(
    () => this.hasTaxId() && this.documentTypes().find((type) => type.code === this.documentCode())?.appliesTo === 'both',
  );

  /** The kind the customer is, for fields and codes asked of one kind only. */
  private readonly buyerKind = computed<TaxpayerKind | null>(() => {
    const issuedTo = this.hasTaxId() ? this.documentTypes().find((type) => type.code === this.documentCode())?.appliesTo : undefined;
    if (issuedTo === 'company' || issuedTo === 'individual') return issuedTo;
    return (this.asksTaxpayerKind() && this.statedKind()) || null;
  });

  /**
   * What the company's authority has every document state about its buyer (AFIP's receiver VAT
   * condition, the SII's giro), required as the server requires it of this buyer.
   */
  /** The answers as the form holds them, for a field that follows another (`dependsOn`). */
  private readonly fiscalAnswers = signal<Readonly<Record<string, unknown>>>({});

  protected readonly buyerFields = computed(() =>
    buyerFieldsBinding(this.countryPack.buyerFiscalFields().map(fiscalFieldOfPack), {
      kind: this.buyerKind(),
      identified: this.hasTaxId(),
      answers: this.fiscalAnswers(),
    }),
  );
  protected readonly kindOfBuyer = this.buyerKind;

  constructor() {
    this.fiscalProfileGroup.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((answers: Record<string, unknown>) => this.fiscalAnswers.set(answers));
    effect(() => syncFiscalFieldControls(this.fiscalProfileGroup, this.buyerFields(), this.fb, { kind: this.buyerKind() }));
    // Required exactly while it is asked, as the server requires it.
    effect(() => {
      const kind = this.form.controls.taxpayerKind;
      kind.setValidators(this.asksTaxpayerKind() ? [Validators.required] : []);
      kind.updateValueAndValidity({ emitEvent: false });
    });
    this.form.controls.identityDocumentTypeCode.valueChanges.subscribe((code) => this.documentCode.set(code ?? ''));
    this.form.controls.taxId.valueChanges.subscribe((taxId) => this.hasTaxId.set(!!taxId?.trim()));
    this.form.controls.taxpayerKind.valueChanges.subscribe((kind) => this.statedKind.set(kind ?? ''));
    this.identityDocuments
      .list({ appliesTo: 'both', usedFor: 'invoicing' })
      .pipe(catchError(() => of([] as IdentityDocumentTypeOption[])))
      .subscribe((types) => {
        this.documentTypes.set(types);
        const control = this.form.get('identityDocumentTypeCode');
        if (control && !control.value) {
          const preset = types.find((type) => type.isDefault) ?? types[0];
          if (preset) control.setValue(preset.code, { emitEvent: false });
        }
        this.documentCode.set(control?.value ?? '');
      });
  }

  ngAfterViewInit(): void {
    //  Se arranca con lo ya tecleado: quien escribió «Ferretería» en el campo y no la encontró no
    //  debería tener que escribirla otra vez aquí.
    //
    //  El FOCO ya no se coloca desde aquí: lo hace `vx-dialog` al adjuntar el panel, guiado por el
    //  `cdkFocusInitial` de la plantilla. Hacerlo en los dos sitios es una carrera, y la que
    //  perdía era esta —el diálogo coloca el foco después—.
    this.form.patchValue({ companyName: this.initialName() });
  }

  protected documentLabel(type: IdentityDocumentTypeOption): string {
    return this.identityDocuments.label(type, (key) => this.translate.instant(key));
  }

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const value = this.form.getRawValue();
    this.saving.set(true);
    this.failure.set(null);

    this.customers
      .createCustomer({
        companyName: value.companyName ?? '',
        country: value.country ?? '',
        //  Cadena vacía no es «sin documento» para el servidor, que la validaría como documento.
        taxId: value.taxId?.trim() || undefined,
        identityDocumentTypeCode: value.taxId?.trim()
          ? (value.identityDocumentTypeCode ?? undefined)
          : undefined,
        // Only what the dialog asked: a kind left from a document issued to both would contradict
        // one issued to a single kind, which says it by itself.
        taxpayerKind: (this.asksTaxpayerKind() && value.taxpayerKind) || undefined,
        email: value.email?.trim() ?? '',
        phone: '',
        fiscalProfile: answeredFiscalFields(value.fiscalProfile as Record<string, unknown>),
      })
      .subscribe({
        next: (customer) => {
          this.saving.set(false);
          this.resolved.emit(customer);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          //  El motivo se queda EN el diálogo. Un aviso que se desvanece obliga a reabrir el
          //  formulario para recordar qué había que corregir, y aquí el dato a corregir está
          //  delante.
          this.failure.set(
            this.errorText.httpErrorMessage(error, 'contacts.customer_form.error_creating_customer'),
          );
        },
      });
  }

  protected cancel(): void {
    this.resolved.emit(null);
  }
}
