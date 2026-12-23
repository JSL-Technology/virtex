import { Component, ChangeDetectionStrategy, inject, OnInit, signal, input, effect, computed } from '@angular/core';
import { Router } from '@angular/router';
import { Observable } from 'rxjs';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';
import { PriceListsService, CreatePriceListDto, UpdatePriceListDto } from '../../../../core/api/price-lists.service';
import { InventoryService } from '../../../../core/api/inventory.service';
import { NotificationService } from '../../../../core/services/notification';
import { Product } from '../../../../core/models/product.model';
import { PriceListItem, PriceListStatus } from '../../../../core/models/price-list.model';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VALIDITY_PRESETS, VxDateRangeComponent, dateOrder } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { TranslateModule, LocaleStore, VxCurrencyNamePipe, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { CurrenciesService, Currency } from '../../../../core/api/currencies.service';
import { EditOnlyDirective } from '../../../../shared/directives/edit-only.directive';

@Component({
  selector: 'app-price-list-form-page',
  imports: [EditOnlyDirective, VxNumberInputDirective, ReactiveFormsModule, LucideAngularModule, TranslateModule, DraftShellComponent, ...VX_FORM_A11Y, ...VX_SELECT, VxDateRangeComponent, VxCurrencyNamePipe],
  templateUrl: './price-list-form.page.html',
  styleUrls: ['./price-list-form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PriceListFormPage implements OnInit {
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  id = input<string>();

  private fb = inject(FormBuilder);
  private router = inject(Router);
  // private route = inject(ActivatedRoute);
  private priceListsService = inject(PriceListsService);
  private inventoryService = inject(InventoryService);
  private notificationService = inject(NotificationService);
  private readonly locale = inject(LocaleStore);
  private readonly currencies = inject(CurrenciesService);

  /**
   * The tenant's currencies (QA A-12). The selector offered three hard-coded ones and started on
   * USD in a Dominican-peso company; it now starts on the books currency and lists the real ones.
   * The list's own currency is always present, so editing a list never blanks its value.
   */
  private readonly tenantCurrencies = signal<Pick<Currency, 'code' | 'name'>[]>([]);
  private readonly selectedCurrency = signal<string | null>(null);
  readonly currencyOptions = computed(() => {
    const options = [...this.tenantCurrencies()];
    for (const code of [this.locale.currency(), this.selectedCurrency()]) {
      if (code && !options.some((option) => option.code === code)) options.unshift({ code, name: code });
    }
    return options;
  });

  protected readonly PlusIcon = Plus;
  protected readonly TrashIcon = Trash2;
  /** A list is priced for a coming month, quarter or year. */
  protected readonly validityPresets = VALIDITY_PRESETS;

  readonly problems = signal<DraftProblem[]>([]);
  /** The record's name once it is loaded: the window's title, and the heading of whoever only looks. */
  readonly recordName = signal<string | null>(null);

  priceListForm!: FormGroup;
  isEditMode = signal(false);
  isLoading = signal(true);
  isSaving = signal(false);

  /**
   * Busca productos en el servidor.
   *
   * Antes la lista de precios descargaba el catálogo entero y lo repetía dentro de un `<select>`
   * por cada línea. Una lista de precios de cien líneas sobre un catálogo de miles era cien copias
   * del catálogo en el DOM.
   */
  protected readonly searchProducts = (query: string, limit: number): Observable<Product[]> =>
    this.inventoryService.searchProducts(query, limit);

  /** Nombra el producto que un id designa: una lista guardada se reabre con sus líneas puestas. */
  protected readonly resolveProduct = (id: string): Observable<Product> =>
    this.inventoryService.getProductById(id);

  protected readonly productName = (product: Product): string => product.name;
  protected readonly productId = (product: Product): string => product.id;
  protected readonly productSku = (product: Product): string | null => product.sku ?? null;
  private priceListId: string | null = null;

  statusOptions: PriceListStatus[] = [PriceListStatus.DRAFT, PriceListStatus.ACTIVE, PriceListStatus.INACTIVE];

  constructor() {
    effect(() => {
      const idValue = this.id();
      if (idValue) {
        this.isEditMode.set(true);
        this.loadPriceListData(idValue);
      } else {
        this.isEditMode.set(false);
        this.isLoading.set(false);
        if (this.lines.length === 0) {
            this.addLine();
        }
      }
    });
  }

  ngOnInit(): void {
    const today = tenantToday();
    // Without permission to read the catalogue (a seller), the books currency is still offered.
    this.currencies.getCurrencies().subscribe({
      next: (all) => this.tenantCurrencies.set(all.map(({ code, name }) => ({ code, name }))),
      error: () => this.tenantCurrencies.set([]),
    });
    this.priceListForm = this.fb.group({
      name: ['', Validators.required],
      currency: [this.locale.currency() ?? '', Validators.required],
      validFrom: [today, Validators.required],
      validTo: [today, Validators.required],
      status: [PriceListStatus.DRAFT, Validators.required],
      isDefault: [false],
      items: this.fb.array([], [Validators.required, Validators.minLength(1)]),
    },
      {
        //  El orden de las dos fechas, que no comprobaba nadie: un rango invertido se
        //  guardaba tal cual. El error cae en el grupo Y en el control tardío, para que
        //  el resumen del armazón de borrador pueda nombrar un campo.
        validators: dateOrder('validFrom', 'validTo'),
      },
    );
  }

  loadPriceListData(id: string): void {
    this.isLoading.set(true);
    this.priceListsService.getPriceListById(id).subscribe({
      next: (priceList) => {
        this.recordName.set(priceList.name);
        this.selectedCurrency.set(priceList.currency);
        this.priceListForm.patchValue({
          ...priceList,
          validFrom: new Date(priceList.validFrom).toISOString().split('T')[0],
          validTo: new Date(priceList.validTo).toISOString().split('T')[0],
        });
        
        this.lines.clear();
        priceList.items.forEach((item: PriceListItem) => {
            this.lines.push(this.createLine(item.productId, Number(item.price), Number(item.minQuantity ?? 1)));
        });

        this.isLoading.set(false);
      },
      error: (error: unknown) => {
        this.notificationService.showHttpError(error, 'masters.price_lists_form.price_list_could_not_loaded');
        this.router.navigate(['/masters/price-lists']);
      },
    });
  }

  get lines(): FormArray {
    return this.priceListForm.get('items') as FormArray;
  }

  createLine(productId = '', price = 0, minQuantity = 1): FormGroup {
    return this.fb.group({
      productId: [productId, Validators.required],
      // From quantity: the same product may appear several times, one price per break.
      minQuantity: [minQuantity, [Validators.required, Validators.min(0.0001)]],
      price: [price, [Validators.required, Validators.min(0)]],
    });
  }

  addLine(): void {
    this.lines.push(this.createLine());
  }

  removeLine(index: number): void {
    if (this.lines.length > 1) {
        this.lines.removeAt(index);
    }
  }

  cancel(): void {
    void this.router.navigate(['/masters/price-lists']);
  }

  savePriceList(): void {
    if (this.priceListForm.invalid) {
      this.priceListForm.markAllAsTouched();
      //  Con veinte líneas de precio, la que falla puede estar fuera de la pantalla: el resumen
      //  entra en el `FormArray` y nombra la línea concreta.
      this.problems.set(
        draftProblems(this.priceListForm, {
          name: 'masters.price_lists_form.list_name',
          status: 'masters.price_lists_form.status',
          currency: 'masters.price_lists_form.currency',
          validFrom: 'masters.price_lists_form.valid_from',
          validTo: 'masters.price_lists_form.valid_until',
          items: 'masters.price_lists_form.price_list_items',
          productId: 'masters.price_lists_form.product',
          minQuantity: 'masters.price_lists_form.min_quantity',
          price: 'masters.price_lists_form.price',
        }),
      );
      return;
    }

    this.problems.set([]);

    if (this.isSaving()) return;
    this.isSaving.set(true);
    
    const formValue = this.priceListForm.getRawValue();

    const priceListId = this.id();
    const operation = priceListId
      ? this.priceListsService.updatePriceList(priceListId, formValue as UpdatePriceListDto)
      : this.priceListsService.createPriceList(formValue as CreatePriceListDto);

    operation.subscribe({
      next: () => {
        this.notificationService.showSuccess(this.isEditMode() ? 'masters.price_lists_form.price_list_updated' : 'masters.price_lists_form.price_list_created');
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/masters/price-lists']).then(() => this.tab?.close());
      },
      error: (err) => {
        this.notificationService.showError(this.isEditMode() ? 'masters.price_lists_form.error_updating_price_list' : 'masters.price_lists_form.error_creating_price_list');
        this.isSaving.set(false);
      },
      complete: () => {
        this.isSaving.set(false);
      }
    });
  }
}
