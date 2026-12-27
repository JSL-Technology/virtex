import { Component, ChangeDetectionStrategy, inject, OnInit, signal, input, effect, computed } from '@angular/core';
import { InvoicesService } from '../../../core/services/invoices';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import { LocaleStore, TranslateModule, FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { composeKey } from '@virtex/shared/types';
import { Router, RouterLink } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideAngularModule, Image, ScanBarcode, Sparkles, X } from 'lucide-angular';
import { AiService, ExternalProductReference, ProductMatch, ProductSuggestion } from '../../ai/data/ai.service';
import { BarcodeScannerComponent } from '../../ai/barcode-scanner/barcode-scanner.component';
import { AuthService } from '../../../core/services/auth';
import { InventoryService, CreateProductDto, UpdateProductDto } from '../../../core/api/inventory.service';
import { NotificationService } from '../../../core/services/notification';
import {
  ProductCategoriesService,
  ProductCategory,
} from '../../../core/api/product-categories.service';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { TranslateService } from '@ngx-translate/core';
import { DraftShellComponent, DraftProblem, applyServerFieldErrors, draftProblems } from '../../../shared/components/gestures';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { UnitOfMeasure, UnitsOfMeasureService } from '../../masters/data/units-of-measure.service';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { LotLinesEditorComponent } from '../lots/lot-lines-editor.component';
import { ProductTrackingService } from '../data/product-tracking.service';
import { ProductUnitsService } from '../data/product-units.service';
import { TRACKING_METHODS, TrackingMethod } from '../data/stock.service';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { EditLockDirective, EditOnlyDirective } from '../../../shared/directives/edit-only.directive';
import { injectScreenAccess } from '../../../core/modules/screen-access';
import { roundTyped } from '@virtex/shared/money';
import { refreshable } from '../../../core/http/reads/refreshable';

/** The form's controls and their label keys: what the problem summary names. */
const PRODUCT_FIELD_LABELS: Record<string, string> = {
  name: 'inventory.product_form.product_name',
  sku: 'inventory.product_form.sku_product_code',
  description: 'inventory.product_form.description',
  price: 'inventory.product_form.sale_price',
  cost: 'inventory.product_form.unit_cost',
  stock: 'inventory.product_form.quantity_stock',
  reorderLevel: 'inventory.product_form.reorder_level',
  categoryId: 'inventory.product_form.category',
  status: 'inventory.product_form.status',
  scalePlu: 'inventory.product_form.scale_plu',
};

/** What a product's numeric(18,6) price and cost columns hold; the API refuses more. */
const MAX_UNIT_AMOUNT = 999_999_999_999;

@Component({
  selector: 'app-product-form-page',
  imports: [EditLockDirective, EditOnlyDirective, CanOpenDirective, NonePipe, VxNumberInputDirective, ReactiveFormsModule, RouterLink, HasPermissionDirective, LucideAngularModule, TranslateModule, DraftShellComponent, BarcodeScannerComponent, LotLinesEditorComponent, ...VX_FORM_A11Y, ...FORMAT_PIPES],
  templateUrl: './product-form.page.html',
  styleUrls: ['./product-form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductFormPage implements OnInit {
  protected readonly access = injectScreenAccess();
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  id = input<string>();

  private fb = inject(FormBuilder);
  private router = inject(Router);
  private readonly errorHandler = inject(ErrorHandlerService);
  // private route = inject(ActivatedRoute);
  private inventoryService = inject(InventoryService);
  private notificationService = inject(NotificationService);
  private categoriesService = inject(ProductCategoriesService);
  private readonly unitsApi = inject(UnitsOfMeasureService);
  private readonly invoices = inject(InvoicesService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly warehousesApi = inject(WarehousesService);

  protected readonly warehousesRead = refreshable(() => this.warehousesApi.list());
  /** Where the opening stock can go; the field shows only when there is a choice. */
  readonly warehouses = computed<Warehouse[]>(() => (this.warehousesRead.value() ?? []).filter((warehouse) => warehouse.isActive));

  protected readonly ImageIcon = Image;
  protected readonly SparklesIcon = Sparkles;
  protected readonly ScanIcon = ScanBarcode;
  protected readonly RemoveIcon = X;
  /** A catalogue key whose leaf comes from data: `('x', 'STOCKOUT_RISK')` → `x.stockout_risk`. */
  protected readonly k = composeKey;

  private readonly ai = inject(AiService);
  private readonly translate = inject(TranslateService);
  private readonly locale = inject(LocaleStore);
  private readonly auth = inject(AuthService);

  /**
   * Whether a photo is read by the AI. Asked once: the plan, the server's configuration and the
   * provider's health are the server's to know. A failure answers "no" and the photo is simply
   * stored, which is what the form did before there was any AI.
   */
  private readonly aiRead = refreshable(() => this.ai.status());
  readonly canUseAi = computed(
    () => !this.isEditMode() && !!this.aiRead.value()?.vision.available && this.auth.hasPermissions(['ai_vision:use']),
  );

  /** Where the photo is in its journey: stored, being read, read, or failed. */
  readonly photoState = signal<'idle' | 'uploading' | 'analysing' | 'done' | 'error'>('idle');
  /** Photos stored for this draft, claimed by the product when it is created. */
  private readonly imageIds = signal<string[]>([]);
  readonly suggestion = signal<ProductSuggestion | null>(null);
  /** The barcode just scanned. It is in its field either way: what is known about it is a bonus. */
  private readonly scanned = signal<string>('');
  private readonly scannedRead = refreshable(() => this.ai.lookupBarcode(this.scanned()), {
    answered: ({ check, reference }) => {
      if (check === 'invalid') this.notificationService.showWarning('ai.scan.check_failed');
      if (reference) this.applyReference(reference);
    },
  });
  /** Products that already carry it. */
  readonly scanMatches = computed<ProductMatch[]>(() => this.scannedRead.value()?.existing ?? []);
  readonly duplicates = computed<ProductMatch[]>(() => {
    const all = [...this.scanMatches(), ...(this.suggestion()?.possibleDuplicates ?? [])];
    return all.filter((match, index) => all.findIndex((other) => other.id === match.id) === index);
  });
  /** The camera scanner is open. */
  readonly scanning = signal(false);
  /** What a public product database said about the barcode, shown for the person to check. */
  readonly reference = computed<ExternalProductReference | null>(() => this.scannedRead.value()?.reference ?? null);
  /**
   * The AI and the public references fill everything except money: price and cost are the
   * company's own, and until someone sets them the product would sell at zero.
   */
  readonly pricingPending = computed(
    () =>
      !this.isEditMode() &&
      (!!this.suggestion()?.isProductPhoto || !!this.reference()) &&
      !(this.priceValue() > 0) &&
      !(this.costValue() > 0),
  );
  /**
   * The fields the AI filled and nobody has touched since, with the model's confidence. A field
   * leaves this map the moment its value changes, so a badge never claims a value the person wrote.
   */
  private readonly suggested = signal<Record<string, number>>({});
  readonly attributes = signal<Array<{ key: string; value: string }>>([]);

  private readonly countryPack = inject(CountryPackService);
  /**
   * What the market asks of a product about its excises (the Dominican ISC of Table I), drawn from
   * the country pack: none in a market that computes no excise by code (audit 2026-12-12, N-03).
   */
  readonly fiscalFields = this.countryPack.productFiscalFields;
  /** The product's fiscal codes as the form holds them; keys the market does not declare are kept. */
  readonly fiscalCodes = signal<Record<string, string>>({});

  setFiscalCode(key: string, value: string): void {
    this.fiscalCodes.update((codes) => ({ ...codes, [key]: value.trim() }));
  }

  /** Qué falta antes de guardar. Se llena al pulsar, no mientras se teclea el primer campo. */
  readonly problems = signal<DraftProblem[]>([]);
  /** The record's name once it is loaded: the window's title, and the heading of whoever only looks. */

  productForm!: FormGroup;
  protected readonly categoriesRead = refreshable(() => this.categoriesService.list());
  /**
   * The tenant's own categories.
   *
   * The field used to be a `<select>` with `Electrónica`, `Accesorios` and `Monitores` written into
   * the template — a demo catalogue from a computer shop, offered to every tenant in every market
   * as the only three things they could be selling.
   */
  readonly categories = computed<ProductCategory[]>(() => this.categoriesRead.value() ?? []);

  protected readonly unitsRead = refreshable(() => this.unitsApi.list());
  /**
   * The units the field offers. The product's own unit is always among them — a code the catalogue
   * does not list (an import, a unit retired later) must not be silently replaced on save. It is
   * offered by its symbol alone, which is all that is known of it: passed as a catalogue key, the
   * screen asked for a text called «und» while the units were on their way.
   */
  private readonly units = computed<UnitOfMeasure[]>(() => this.unitsRead.value() ?? []);
  readonly unitOptions = computed<Array<{ symbol: string; label: string }>>(() => {
    this.locale.language();
    const units: Array<Pick<UnitOfMeasure, 'symbol' | 'nameKey' | 'name'>> = this.units().length
      ? this.units()
      : [{ symbol: 'UND', nameKey: 'uom.unit' }];
    const current = this.currentUnit();
    const offered = current && !units.some((unit) => unit.symbol === current) ? [{ symbol: current }, ...units] : units;
    return offered.map(({ symbol, name, nameKey }: Pick<UnitOfMeasure, 'symbol' | 'nameKey' | 'name'>) => {
      const words = name ?? (nameKey ? this.translate.instant(nameKey) : '');
      return { symbol, label: words ? `${symbol} · ${words}` : symbol };
    });
  });
  private readonly currentUnit = signal<string | null>(null);

  /**
   * Its packagings (audit 2026-11-07, INV-14): what one box, pack or sack holds of the unit stock
   * is counted in. A row with no unit is ignored; one with a unit needs a positive quantity.
   */
  readonly packagings = signal<Array<{ unitOfMeasure: string; factor: number | null }>>([]);
  /** The stock unit as the form has it now, for the «= 24 UND» beside each packaging. */
  readonly stockUnit = signal<string>('UND');

  /** Units a packaging, a purchase or a sales unit can be: any but the stock unit. */
  readonly otherUnits = computed(() => this.unitOptions().filter((unit) => unit.symbol !== this.stockUnit()));

  /** A packaging row the server would refuse: a unit with no positive quantity, or one repeated. */
  readonly packagingProblem = computed<string | null>(() => {
    const seen = new Set<string>();
    for (const row of this.packagings()) {
      if (!row.unitOfMeasure) continue;
      if (!(Number(row.factor) > 0)) return 'inventory.product_form.packaging_needs_quantity';
      if (seen.has(row.unitOfMeasure)) return 'inventory.product_form.packaging_repeated';
      seen.add(row.unitOfMeasure);
    }
    return null;
  });

  addPackaging(): void {
    this.packagings.update((rows) => [...rows, { unitOfMeasure: '', factor: null }]);
  }

  removePackaging(index: number): void {
    this.packagings.update((rows) => rows.filter((_, i) => i !== index));
  }

  setPackaging(index: number, change: Partial<{ unitOfMeasure: string; factor: number | null }>): void {
    this.packagings.update((rows) => rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  }

  /** `number` inputs give a string; blank is «not given». */
  factorInput(value: string): number | null {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  isEditMode = signal(false);
  readonly saving = signal(false);
  imagePreview = signal<string | ArrayBuffer | null>(null);
  private productId: string | null = null;

  constructor() {
    effect(() => {
      const idValue = this.id();
      if (idValue) {
        this.isEditMode.set(true);
        this.productRead.load();
      } else {
        this.isEditMode.set(false);
      }
    });
  }

  ngOnInit(): void {
    this.aiRead.load();
    this.invoicingRead.load();
    this.categoriesRead.load();
    this.unitsRead.load();
    this.warehousesRead.load();
    this.productForm = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(255)]],
      sku: [''],
      description: [''],
      categoryId: [null],
      // The server's ceiling, so a price it would refuse is named here, by field (QA R3-M15).
      price: [0, [Validators.required, Validators.min(0), Validators.max(MAX_UNIT_AMOUNT)]],
      cost: [0, [Validators.min(0), Validators.max(MAX_UNIT_AMOUNT)]],
      //  Lo que el artículo tiene al crearlo: su saldo inicial, en el almacén que se elija.
      stock: [0, [Validators.required, Validators.min(0)]],
      warehouseId: [''],
      reorderLevel: [0],
      status: ['Active', Validators.required],
      //  Bien o servicio: un servicio no se cuenta ni mueve existencias.
      kind: ['GOOD'],
      //  Unit of measure, from the platform catalogue. `UND` is what the column defaults to.
      unitOfMeasure: ['UND'],
      //  Las unidades en que se compra y se vende por defecto (INV-14): vacías, la de inventario.
      purchaseUnitOfMeasure: [null as string | null],
      salesUnitOfMeasure: [null as string | null],
      //  Seguimiento por lote o por número de serie, y fecha de vencimiento por lote (V4). Cambia
      //  solo mientras no hay existencias; el servidor lo hace cumplir.
      trackingMethod: ['NONE' as TrackingMethod],
      tracksExpiry: [{ value: false, disabled: true }],
      //  Al crear con saldo inicial un artículo con lotes: qué lotes son ese saldo.
      openingLots: [[] as Array<{ code?: string | null; quantity: number; expiryDate?: string | null; manufacturedOn?: string | null }>],
      //  Tratamiento fiscal y tasa. El formulario no los tenía, así que todo producto nacía
      //  «gravado al 0 %» y el punto de venta cobraba sin impuesto (QA C-08). La tasa se elige de
      //  las que el mercado del inquilino aplica y viaja como fracción (0.18), nunca como 18.
      taxTreatment: ['TAXED'],
      taxRate: [null as number | null],
      //  Un impuesto de monto fijo por unidad del catálogo (FAC-TX-01): el selectivo específico.
      exciseTaxId: [null as string | null],
      barcode: ['', [Validators.maxLength(64), Validators.pattern(/^[0-9A-Za-z-]*$/)]],
      brand: ['', [Validators.maxLength(120)]],
      //  El código del artículo en las balanzas de la tienda (V6): la etiqueta que imprime la
      //  balanza lo lleva y la caja lo reconoce. De 1 a 6 dígitos; los ceros a la izquierda no cuentan.
      scalePlu: ['', [Validators.pattern(/^\s*\d{0,6}\s*$/)]],
    });

    this.productForm.get('cost')?.valueChanges.subscribe((cost) => this.costValue.set(Number(cost) || 0));
    this.productForm.get('unitOfMeasure')?.valueChanges.subscribe((unit) => this.stockUnit.set(unit || 'UND'));
    this.productForm.get('price')?.valueChanges.subscribe((price) => this.priceValue.set(Number(price) || 0));

    // A suggestion stops being one as soon as the person changes the field.
    for (const field of SUGGESTIBLE_FIELDS) {
      this.productForm.get(field)?.valueChanges.subscribe(() => {
        if (this.applyingSuggestion) return;
        this.suggested.update((map) => {
          if (!(field in map)) return map;
          const { [field]: _removed, ...rest } = map;
          return rest;
        });
      });
    }

    this.productForm.get('taxTreatment')?.valueChanges.subscribe((treatment) => {
      const rate = this.productForm.get('taxRate');
      if (treatment !== 'TAXED') rate?.setValue(0, { emitEvent: false });
      else if (!Number(rate?.value)) rate?.setValue(this.taxRates()[0] ?? null, { emitEvent: false });
    });
    this.productForm.get('trackingMethod')?.valueChanges.subscribe((method: TrackingMethod) => {
      this.trackingValue.set(method);
      const expiry = this.productForm.get('tracksExpiry');
      // An expiry is written on a lot: without lots there is nothing to write it on.
      if (method === 'NONE') {
        expiry?.setValue(false, { emitEvent: false });
        expiry?.disable({ emitEvent: false });
        this.productForm.get('openingLots')?.setValue([], { emitEvent: false });
      } else {
        expiry?.enable({ emitEvent: false });
      }
    });
    this.productForm.get('tracksExpiry')?.valueChanges.subscribe((value) => this.expiryValue.set(Boolean(value)));
    this.productForm.get('stock')?.valueChanges.subscribe((value) => this.openingStock.set(Number(value) || 0));
    this.productForm.get('kind')?.valueChanges.subscribe((kind) => {
      // A service is sold by the service unless someone already chose a unit.
      const unit = this.productForm.get('unitOfMeasure');
      if (kind === 'SERVICE') {
        this.packagings.set([]);
        // A service is not kept in a warehouse, so it has no lots either.
        this.productForm.get('trackingMethod')?.setValue('NONE');
      }
      if (unit && !unit.dirty) unit.setValue(kind === 'SERVICE' ? 'SRV' : 'UND', { emitEvent: false });
      const stock = this.productForm.get('stock');
      if (kind === 'SERVICE') {
        stock?.setValue(0, { emitEvent: false });
        stock?.disable({ emitEvent: false });
      } else if (!this.isEditMode()) {
        stock?.enable({ emitEvent: false });
      }
    });
  }

  /** The rates the tenant's market levies, highest first — the standard rate leads. */
  readonly taxRates = computed(() => this.invoicingRead.value()?.taxRates ?? []);
  /** The fixed taxes in force, to charge per unit beside the rate (FAC-TX-01). */
  readonly fixedTaxes = computed(() => this.invoicingRead.value()?.fixedTaxes ?? []);
  private readonly invoicingRead = refreshable(() => this.invoices.context());

  /** Preselect the standard rate on a new product once the market's rates are known. */
  private readonly presetRate = effect(() => {
    const standard = this.taxRates()[0];
    const control = this.productForm?.get('taxRate');
    if (standard !== undefined && control && control.value === null && !this.isEditMode()) {
      control.setValue(standard, { emitEvent: false });
    }
  });

  private readonly productRead = refreshable(() => this.inventoryService.getProductById(this.id()!), {
    answered: (product) => {
      this.productForm.patchValue(product);
      this.attributes.set(
        Object.entries(product.attributes ?? {}).map(([key, value]) => ({ key, value: String(value) })),
      );
      this.fiscalCodes.set({ ...(product.fiscalCodes ?? {}) });
      this.currentUnit.set(product.unitOfMeasure ?? null);
      this.stockUnit.set(product.unitOfMeasure ?? 'UND');
      this.packagings.set(
        (product.unitConversions ?? []).map((row) => ({ unitOfMeasure: row.unitOfMeasure, factor: Number(row.factor) })),
      );
      this.onHand.set(Number(product.stock ?? 0));
      this.trackingValue.set(product.trackingMethod ?? 'NONE');
      this.expiryValue.set(Boolean(product.tracksExpiry));
      if ((product.trackingMethod ?? 'NONE') !== 'NONE') this.productForm.get('tracksExpiry')?.enable({ emitEvent: false });
      // Tracking changes only with nothing in stock: said here, enforced by the server.
      if (Number(product.stock ?? 0) !== 0) {
        this.productForm.get('trackingMethod')?.disable({ emitEvent: false });
        this.productForm.get('tracksExpiry')?.disable({ emitEvent: false });
      }
      //  Las existencias son el saldo de los movimientos: se ven aquí y se cambian con un ajuste
      //  de inventario, que tiene almacén, motivo, número y asiento. El costo de lo que ya se tiene
      //  también: cambiarlo revalúa existencias, y eso es un ajuste.
      this.productForm.get('stock')?.disable({ emitEvent: false });
      if (Number(product.stock ?? 0) !== 0 && product.kind !== 'SERVICE') {
        this.productForm.get('cost')?.disable({ emitEvent: false });
      }
      if (product.imageUrl) {
        this.imagePreview.set(product.imageUrl);
      }
    },
  });
  readonly recordName = computed<string | null>(() => this.productRead.value()?.name ?? null);
  protected readonly working = computed(() => this.saving() || this.productRead.loading());

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => this.imagePreview.set(reader.result);
    reader.readAsDataURL(file);
    // Choosing the same file again must fire `change` again.
    input.value = '';

    if (this.canUseAi()) this.analysePhoto(file);
    else this.storePhoto(file);
  }

  /**
   * Store the photo so the product can claim it when it is saved, with no analysis. For a product that
   * exists too: its new photo was shown on screen and never sent, and saving lost it in silence.
   */
  private storePhoto(file: File): void {
    this.photoState.set('uploading');
    const productId = this.id();
    const upload = productId ? this.inventoryService.uploadImageFor(productId, file) : this.inventoryService.uploadProductImage(file);
    upload.subscribe({
      next: ({ id }) => {
        this.imageIds.set([id]);
        this.photoState.set('done');
        // Nothing else on the form may have changed: the photo alone is something to save.
        this.productForm.markAsDirty();
      },
      error: (err) => {
        this.photoState.set('error');
        this.notificationService.showHttpError(err, 'ai.photo.upload_failed');
      },
    });
  }

  /** Store the photo AND propose the catalogue entry it shows. Nothing is saved until the person saves. */
  private analysePhoto(file: File): void {
    this.photoState.set('analysing');
    this.suggestion.set(null);
    this.ai.suggestProductFromImage(file).subscribe({
      next: (suggestion) => {
        this.imageIds.set([suggestion.imageId]);
        this.suggestion.set(suggestion);
        this.photoState.set('done');
        if (!suggestion.isProductPhoto) {
          this.notificationService.showWarning('ai.photo.not_a_product');
          return;
        }
        this.applySuggestion(suggestion);
      },
      error: (err) => {
        //  The form works by hand exactly as before; the photo is still stored if it can be.
        this.photoState.set('error');
        this.notificationService.showHttpError(err, 'ai.photo.analysis_failed');
        this.storePhoto(file);
      },
    });
  }

  private applyingSuggestion = false;

  /**
   * Fill the fields the person has not touched. A value already typed is never overwritten — the
   * suggestion is help, not authority — and a barcode that failed its check digit is left out.
   */
  private applySuggestion(s: ProductSuggestion): void {
    const filled: Record<string, number> = {};
    const set = (field: string, value: unknown, confidence: number) => {
      const control = this.productForm.get(field);
      if (!control || control.dirty || control.disabled || value === null || value === undefined || value === '') return;
      control.setValue(value);
      filled[field] = confidence;
    };

    this.applyingSuggestion = true;
    try {
      set('name', s.name.value, s.name.confidence);
      set('description', s.description.value, s.description.confidence);
      set('brand', s.brand.value, s.brand.confidence);
      if (s.barcode.check !== 'invalid') set('barcode', s.barcode.value, s.barcode.confidence);
      if (s.categoryId.value && this.categories().some((c) => c.id === s.categoryId.value)) {
        set('categoryId', s.categoryId.value, s.categoryId.confidence);
      }
      set('kind', s.kind.value, s.kind.confidence);
      if (this.unitOptions().some((u) => u.symbol === s.unitOfMeasure.value)) {
        set('unitOfMeasure', s.unitOfMeasure.value, s.unitOfMeasure.confidence);
      }
      set('taxTreatment', s.taxTreatment.value, s.taxTreatment.confidence);
      if (s.taxTreatment.value === 'TAXED' && s.taxRate > 0 && this.taxRates().includes(s.taxRate)) {
        set('taxRate', s.taxRate, s.taxTreatment.confidence);
      }
    } finally {
      this.applyingSuggestion = false;
    }
    if (!this.attributes().length) {
      this.attributes.set(Object.entries(s.attributes).map(([key, value]) => ({ key, value })));
    }
    // The maker, when the label names one, is kept as an attribute: the catalogue has no column
    // for it, and it is what a buyer searches by when the brand is a distributor's.
    if (s.manufacturer.value) this.addAttribute(this.translate.instant('ai.product.manufacturer_attribute'), s.manufacturer.value);
    this.suggested.set(filled);
    if (Object.keys(filled).length) this.productForm.markAsDirty();
  }

  /** The model's confidence in a field it filled, or null when the field is the person's own. */
  confidenceOf(field: string): number | null {
    return this.suggested()[field] ?? null;
  }

  /**
   * A price from the tenant's own numbers: the cost entered, times the median markup of the
   * category's products. Never from the model.
   */
  readonly suggestedPrice = computed(() => {
    const markup = this.suggestion()?.pricing.typicalMarkup;
    const cost = Number(this.costValue());
    return markup && cost > 0 ? roundTyped(cost * markup) : null;
  });
  private readonly costValue = signal<number>(0);
  private readonly priceValue = signal<number>(0);

  applySuggestedPrice(): void {
    const price = this.suggestedPrice();
    if (price !== null) {
      this.productForm.get('price')?.setValue(price);
      this.productForm.get('price')?.markAsDirty();
    }
  }

  addAttribute(key: string, value: string): void {
    const k = key.trim().slice(0, 40);
    const v = value.trim().slice(0, 120);
    if (!k || !v) return;
    this.attributes.update((list) => [...list.filter((a) => a.key !== k), { key: k, value: v }].slice(0, 20));
    this.productForm.markAsDirty();
  }

  removeAttribute(key: string): void {
    this.attributes.update((list) => list.filter((a) => a.key !== key));
    this.productForm.markAsDirty();
  }

  /** A barcode read by the camera (or typed in the scanner): what is it? */
  onScanned(code: string): void {
    this.scanning.set(false);
    const control = this.productForm.get('barcode');
    if (control && !control.disabled) {
      control.setValue(code);
      control.markAsDirty();
    }
    this.scanned.set(code);
    this.scannedRead.load();
  }

  /** Fill only what the person has not typed, from a public reference they are shown and can check. */
  private applyReference(reference: ExternalProductReference): void {
    for (const [field, value] of [['name', reference.name], ['brand', reference.brand]] as const) {
      const control = this.productForm.get(field);
      if (value && control && !control.dirty && !control.value) {
        control.setValue(value);
        control.markAsDirty();
      }
    }
    if (reference.quantity && !this.attributes().some((a) => a.value === reference.quantity)) {
      this.addAttribute(this.translate.instant('ai.product.quantity_attribute'), reference.quantity);
    }
  }

  cancel(): void {
    void this.router.navigate(['/inventory/products']);
  }

  /** Stock as loaded: it is shown, never edited here. */
  readonly onHand = signal<number | null>(null);

  // ── Lots and serial numbers (V4) ───────────────────────────────────────────────────────────
  protected readonly trackingMethods = TRACKING_METHODS;
  private readonly productTracking = inject(ProductTrackingService);
  private readonly productUnits = inject(ProductUnitsService);
  readonly trackingValue = signal<TrackingMethod>('NONE');
  readonly expiryValue = signal(false);
  readonly openingStock = signal(0);
  /** A new tracked product with an opening stock states which lots that stock is. */
  readonly needsOpeningLots = computed(() => !this.isEditMode() && this.trackingValue() !== 'NONE' && this.openingStock() > 0);

  protected trackingKey(method: TrackingMethod): string {
    return `inventory.product_form.tracking.${method.toLowerCase()}`;
  }

  /** The kardex of this product, and a new adjustment for it — where its stock is changed. */
  protected readonly kardexLink = computed(() => this.organization.urlFor('/inventory/movements'));
  protected readonly adjustLink = computed(() => this.organization.urlFor('/inventory/adjustments/new'));

  saveProduct(): void {
    if (this.productForm.invalid) {
      this.productForm.markAllAsTouched();
      this.problems.set(
        draftProblems(this.productForm, PRODUCT_FIELD_LABELS),
      );
      return;
    }

    this.problems.set([]);

    const packagingProblem = this.packagingProblem();
    if (packagingProblem) {
      this.notificationService.showError(packagingProblem);
      return;
    }

    const formValue = this.productForm.getRawValue();
    //  Todos los empaques: lo que se envía reemplaza lo que había (INV-14).
    formValue.unitConversions = this.packagings()
      .filter((row) => row.unitOfMeasure)
      .map((row) => ({ unitOfMeasure: row.unitOfMeasure, factor: Number(row.factor) }));
    formValue.purchaseUnitOfMeasure ||= null;
    formValue.salesUnitOfMeasure ||= null;
    formValue.scalePlu = String(formValue.scalePlu ?? '').trim() || null;
    const productId = this.id();
    //  Los lotes del saldo inicial solo existen al crear un artículo con lotes y con saldo.
    if (productId || !this.needsOpeningLots() || !formValue.openingLots?.length) delete (formValue as { openingLots?: unknown }).openingLots;
    //  Un seguimiento bloqueado (hay existencias) no se envía: no cambió.
    if (this.productForm.get('trackingMethod')?.disabled) {
      delete (formValue as { trackingMethod?: unknown }).trackingMethod;
      delete (formValue as { tracksExpiry?: unknown }).tracksExpiry;
    }
    formValue.attributes = this.attributes().length
      ? Object.fromEntries(this.attributes().map((a) => [a.key, a.value]))
      : null;
    if (this.imageIds().length) formValue.imageIds = this.imageIds();
    const codes = Object.entries(this.fiscalCodes()).filter(([, value]) => value);
    formValue.fiscalCodes = codes.length ? Object.fromEntries(codes) : null;

    //  What is held is changed by documents — adjustments, transfers, sales, receipts — never by
    //  editing the product; neither is the cost of stock already held.
    if (productId) {
      delete (formValue as { stock?: unknown }).stock;
      delete (formValue as { warehouseId?: unknown }).warehouseId;
      if (this.productForm.get('cost')?.disabled) delete (formValue as { cost?: unknown }).cost;
    } else if (!formValue.warehouseId) {
      delete (formValue as { warehouseId?: unknown }).warehouseId;
    }

    this.saving.set(true);

    const operation = productId
      ? this.inventoryService.updateProduct(productId, formValue as UpdateProductDto)
      : this.inventoryService.createProduct(formValue as CreateProductDto);

    operation.subscribe({
      next: () => {
        if (productId) {
          this.productTracking.forget(productId);
          this.productUnits.forget(productId);
        }
        this.notificationService.showSuccess(this.isEditMode() ? 'inventory.product_form.product_updated' : 'inventory.product_form.product_created');
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/inventory/products']).then(() => this.tab?.close());
      },
      error: (err) => {
        //  El motivo real —SKU repetido, nombre de más de 255 caracteres— y no un «Error al crear
        //  el producto» que no dice qué corregir (QA A-17).
        this.notificationService.showHttpError(
          err,
          this.isEditMode() ? 'inventory.product_form.error_updating_product' : 'inventory.product_form.error_creating_product',
        );
        this.saving.set(false);
        // The field the server named is marked and listed, not only mentioned (QA R3-B01).
        if (applyServerFieldErrors(this.productForm, this.errorHandler.describe(err).fieldErrors)) {
          this.problems.set(draftProblems(this.productForm, PRODUCT_FIELD_LABELS));
        }
      }
    });
  }
}

/** The fields a photo can fill. */
const SUGGESTIBLE_FIELDS = [
  'name',
  'description',
  'brand',
  'barcode',
  'categoryId',
  'kind',
  'unitOfMeasure',
  'taxTreatment',
  'taxRate',
] as const;
