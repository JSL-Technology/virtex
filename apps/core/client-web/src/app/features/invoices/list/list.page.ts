import { PERMISSIONS } from '@virtex/shared/types';
import { VxBranchLabelComponent, VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { Component, ChangeDetectionStrategy, signal, inject, OnInit, computed, effect, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Ban, Copy, Download, FileDown, FileMinus, FilePen, FileSpreadsheet, HandCoins, LucideAngularModule, Mail, PlusCircle, Printer, RotateCw, Send, Trash2 } from 'lucide-angular';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import {
  InvoicesService,
  Invoice,
  InvoiceStatus,
  InvoiceQuery,
} from '../../../core/services/invoices';
import { NotificationService } from '../../../core/services/notification';
import { InvoiceStanding, invoiceStanding, WITHOUT_FISCAL_VALIDITY } from '../../../core/services/invoice-status';
import { CountryService } from '../../../core/services/country.service';
import { TranslateModule, FORMAT_PIPES, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { TranslateService } from '@ngx-translate/core';
import {
  CsvValue,
  downloadCsv,
  reportFilename,
  toCsv,
} from '../../../core/export/csv-export';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxPagerComponent } from '../../../shared/components/pager';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { TableSort, VX_SORT } from '../../../shared/components/sort';

type InvoiceSortKey = 'number' | 'fiscalNumber' | 'customer' | 'issueDate' | 'dueDate' | 'total' | 'status';

/**
 * The invoice list.
 *
 * ## What changed
 *
 * It used to request EVERY invoice of the tenant on every visit and then search, filter and sort the
 * result in memory — over a table whose only index was its primary key, so each visit was a
 * sequential scan of every tenant's invoices. Filtering and pagination now happen in the database,
 * and the page requests one page at a time.
 *
 * Sorting is done by the server (QA B-01): sorting a page of fifty rows by a column would reorder
 * that page only, which is worse than not offering it. A header click sends the column and returns
 * to the first page; with no column chosen the order is the server's, newest first.
 */
/** What the detail page's `canCredit` says: an issued invoice not yet fully credited. */
function creditable(invoice: Invoice): boolean {
  return (
    invoice.type === 'INVOICE' &&
    !['Draft', 'Void', 'Credit Note'].includes(invoice.status) &&
    Number(invoice.creditedTotal ?? 0) < Number(invoice.total ?? 0)
  );
}

@Component({
  selector: 'app-invoices-list-page',
  standalone: true,
  imports: [...VX_SORT, ...VX_CONTEXT_MENU, RowLinkDirective, CanOpenDirective, RouterLink, LucideAngularModule, FormsModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, ...VX_FORM_A11Y, VxBadgeComponent, VxPagerComponent, VxBranchPickerComponent, VxBranchLabelComponent],
  templateUrl: './list.page.html',
  styleUrls: ['./list.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoicesListPage implements OnInit {
  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly SpreadsheetIcon = FileSpreadsheet;

  private invoicesService = inject(InvoicesService);
  private notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly intents = inject(DocumentIntentService);

  /**
   * The row's menu (QA R3-B08): what this invoice allows in its state, for this user — the same
   * actions its own screen offers, which run there (`DocumentIntentService`), with their dialogs.
   * The table's menu: a new invoice, refresh and export.
   */
  readonly invoicesMenu: ListMenuConfig<Invoice> = {
    resource: 'invoices',
    relationshipMapType: 'SALES_INVOICE',
    table: [
      {
        id: 'list',
        items: [
          { id: 'new', label: 'invoices.list.new_sales_invoice', icon: PlusCircle, permission: PERMISSIONS.INVOICES_CREATE, run: () => void this.router.navigate(['/invoices/new']) },
          { id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.loadInvoices() },
          { id: 'export', label: 'actions.export', icon: Download, run: () => this.exportToCsv() },
        ],
      },
    ],
    row: (ctx) => {
      const invoice = ctx.entity as Invoice;
      const ask = (action: string) => () => this.intents.request(`/invoices/${invoice.id}`, action);
      const draft = invoice.status === 'Draft';
      const issued = !draft && invoice.status !== 'Void';
      return [
        {
          id: 'document',
          items: [
            { id: 'edit-draft', label: 'invoices.detail.edit_draft', icon: FilePen, permission: PERMISSIONS.INVOICES_EDIT, visible: () => draft, run: () => void this.router.navigate(['/invoices', invoice.id, 'edit']) },
            { id: 'issue', label: 'invoices.detail.issue_document', icon: Send, permission: PERMISSIONS.INVOICES_CREATE, visible: () => draft, run: ask('issue') },
            { id: 'collect', label: 'invoices.invoice_toolbar.collect', icon: HandCoins, permission: PERMISSIONS.ACCOUNTS_RECEIVABLE_COLLECT, visible: () => this.canCollect(invoice), run: ask('collect') },
            { id: 'email', label: 'invoices.invoice_toolbar.send', icon: Mail, visible: () => issued, run: ask('email') },
            { id: 'pdf', label: 'invoices.invoice_toolbar.pdf', icon: FileDown, visible: () => !draft, run: ask('pdf') },
            { id: 'print', label: 'invoices.invoice_toolbar.print', icon: Printer, visible: () => !draft, run: ask('print') },
            { id: 'duplicate', label: 'actions.duplicate', icon: Copy, permission: PERMISSIONS.INVOICES_CREATE, visible: () => invoice.type === 'INVOICE', run: ask('duplicate') },
          ],
        },
        {
          id: 'corrections',
          items: [
            { id: 'credit-note', label: 'invoices.detail.credit_note', icon: FileMinus, permission: PERMISSIONS.INVOICES_VOID, visible: () => creditable(invoice), run: ask('credit-note') },
            { id: 'void', label: 'invoices.detail.void_invoice', icon: Ban, danger: true, permission: PERMISSIONS.INVOICES_VOID, visible: () => creditable(invoice), run: ask('void') },
            { id: 'delete-draft', label: 'invoices.detail.delete_draft', icon: Trash2, danger: true, permission: PERMISSIONS.INVOICES_EDIT, visible: () => draft, run: ask('delete-draft') },
          ],
        },
      ];
    },
  };
  /** The branch column and filter appear only for a company that uses branches. */
  protected readonly branches = inject(BranchesService);

  invoices = signal<Invoice[]>([]);
  /** The server orders the rows; this holds which column and which way (QA B-01). */
  readonly sort = new TableSort<Invoice, InvoiceSortKey>();
  isLoading = signal(true);
  error = signal<string | null>(null);
  today = tenantToday();

  searchTerm = signal('');
  statusFilter = signal<InvoiceStatus | typeof WITHOUT_FISCAL_VALIDITY | 'All'>('All');
  /** The filter value of the documents the authority holds nothing valid for (QA-20). */
  protected readonly withoutFiscalValidity = WITHOUT_FISCAL_VALIDITY;
  private readonly countries = inject(CountryService);
  /** Empty: every branch the person may see. */
  branchFilter = signal<string | null>(null);
  page = signal(1);
  limit = signal(50);
  total = signal(0);
  pages = signal(1);

  /** The rows currently on screen; the server has already filtered and ordered them. */
  filteredInvoices = computed(() => this.invoices());

  hasPrevious = computed(() => this.page() > 1);
  hasNext = computed(() => this.page() < this.pages());
  rangeLabel = computed(() => {
    // Estaba compuesto con literales en español —«Sin facturas», «… de …»— dentro de un `computed`,
    // donde ninguna revisión de plantillas lo iba a encontrar.
    if (this.total() === 0) return this.translate.instant('invoices.list.range_empty');
    const from = (this.page() - 1) * this.limit() + 1;
    const to = Math.min(this.total(), from + this.invoices().length - 1);
    return this.translate.instant('invoices.list.range', { from, to, total: this.total() });
  });

  constructor() {
    // La búsqueda vive en el armazón y se escribe letra a letra. Recargar en cada pulsación sería
    // una petición por tecla; esperar al `blur`, como hacía antes, obliga a pulsar fuera para ver
    // el resultado. Un retardo corto es lo que hace que buscar se sienta como buscar.
    let handle: ReturnType<typeof setTimeout> | undefined;
    effect((onCleanup) => {
      const term = this.searchTerm();
      if (term === this.appliedSearch) return;
      handle = setTimeout(() => {
        this.appliedSearch = term;
        this.applyFilters();
      }, 300);
      onCleanup(() => clearTimeout(handle));
    });

    // A new order is a new result set: back to the first page. The first run is the initial
    // state, which `ngOnInit` already loads.
    let initial = true;
    effect(() => {
      this.sort.state();
      if (initial) {
        initial = false;
        return;
      }
      untracked(() => this.applyFilters());
    });
  }

  /** Último término ya enviado al servidor, para no repetir la consulta al restaurar la ventana. */
  private appliedSearch = '';

  ngOnInit(): void {
    this.loadInvoices();
  }

  /**
   * Abre la factura como pestaña PERMANENTE (doble clic en la fila). El clic simple
   * del enlace la abre en vista previa reutilizable; el doble clic la fija, igual
   * que en VS Code. La intención viaja en `history.state` y la interpreta el puente
   * Router→Tabs.
   */
  openPermanent(id: number | string): void {
    void this.router.navigate(['/invoices', id], { state: { tabIntent: 'permanent' } });
  }

  loadInvoices(): void {
    this.isLoading.set(true);
    this.error.set(null);

    const query: InvoiceQuery = {
      page: this.page(),
      limit: this.limit(),
      search: this.searchTerm() || undefined,
      ...this.statusQuery(),
      branchId: this.branchFilter() ?? undefined,
      sort: this.sort.state().key ?? undefined,
      direction: this.sort.state().key ? this.sort.state().direction : undefined,
    };

    this.invoicesService.getInvoices(query).subscribe({
      next: (result) => {
        this.invoices.set(result.items);
        this.total.set(result.total);
        this.pages.set(result.pages);
        this.isLoading.set(false);
      },
      error: () => {
        this.error.set('invoices.list.load_failed');
        this.notificationService.showError('invoices.list.load_failed');
        this.isLoading.set(false);
      },
    });
  }

  /** Any change to a filter returns to the first page: page 3 of a different result set is noise. */
  applyFilters(): void {
    this.page.set(1);
    this.loadInvoices();
  }

  /** Una página concreta, no un desplazamiento: el paginador sabe a cuál quiere ir. */
  goToPage(page: number): void {
    if (page < 1 || page > this.pages()) return;
    this.page.set(page);
    this.loadInvoices();
  }

  /**
   * Cuántas filas por página.
   *
   * Vuelve a la primera: mantener el número mientras cambia lo que significa deja al lector en un
   * sitio que no eligió, y con 100 por página la «página 9» de antes puede no existir.
   */
  changePageSize(size: number): void {
    this.limit.set(size);
    this.page.set(1);
    this.loadInvoices();
  }

  /**
   * What the filter asks the server for (QA-20). A stored status the authority's verdict can
   * outrank — Por cobrar, Pagada, Parcial — asks for the documents with fiscal validity only, so
   * every row it returns wears the badge the filter names; the rejected E31 the QA run found under
   * «Por cobrar» is under «Sin validez fiscal» now.
   */
  private statusQuery(): Pick<InvoiceQuery, 'status' | 'fiscalValidity'> {
    const filter = this.statusFilter();
    if (filter === 'All') return {};
    if (filter === WITHOUT_FISCAL_VALIDITY) return { fiscalValidity: 'none' };
    return { status: filter, fiscalValidity: filter === 'Draft' || filter === 'Void' ? undefined : 'valid' };
  }

  /**
   * Where the document stands, as a catalogue key and a tone.
   *
   * Both come from `core/services/invoice-status`, which every screen that shows a status now
   * shares. This page used to keep its own: five cases and a default of `invoices.list.status_filter`,
   * which is the column heading "Estado" — so a draft invoice in the register wore a badge reading
   * **Status**, in a table whose own column was already called that. A document its authority
   * rejected or never received reads «Sin validez fiscal», not its stored status (QA-20).
   *
   * The tone is a meaning, not a CSS class: `vx-badge` decides the colour once.
   */
  standingOf(invoice: Pick<Invoice, 'status' | 'fiscalCause'>): InvoiceStanding {
    return invoiceStanding(invoice);
  }

  /** Why the badge does not read the document's status, for its hover text; null when it does. */
  standingReason(invoice: Pick<Invoice, 'status' | 'fiscalCause'>): string | null {
    const reason = invoiceStanding(invoice).reasonKey;
    return reason ? (this.translate.instant(reason, { authority: this.fiscalAuthority() }) as string) : null;
  }

  /** The tax authority of the company's market (`DGII`, `SAT`…), as the reasons name it. */
  private fiscalAuthority(): string {
    return this.countries.currentCountry()?.fiscalAuthority ?? '—';
  }

  /** Anulada: ya no admite trabajo, y se tacha. «Credit Note» es una nota de crédito vigente, no una factura anulada. */
  isVoid(status: Invoice['status']): boolean {
    return status === 'Void';
  }

  /**
   * Export what the current filter selects, not just the page on screen.
   *
   * The previous version exported the rows it happened to be holding, which silently produced a
   * partial file whenever the list was paginated.
   */
  /**
   * ## Why this is a CSV and not a workbook
   *
   * It used to build one with `xlsx@0.18.5`, which `npm audit` reports with two HIGH advisories —
   * prototype pollution (GHSA-4r6h-8v6p-xvw6) and a regular-expression denial of service
   * (GHSA-5pgg-2g8v-p4x9). The registry copy is frozen at that version, so there was nothing to
   * upgrade to, and it was being shipped in the browser bundle for one export.
   *
   * Every other export in the product already goes through `csv-export`, which writes the `sep=`
   * line and the byte-order mark Excel needs, and picks the delimiter from the reader's locale —
   * so the file opens in Excel with its columns split, which is what the button was for.
   */
  exportToCsv(): void {
    this.invoicesService
      .getInvoices({
        limit: 200,
        search: this.searchTerm() || undefined,
        ...this.statusQuery(),
        branchId: this.branchFilter() ?? undefined,
      })
      .subscribe({
        next: (result) => {
          // Translated, and named for what they are. The headers were hardcoded Spanish, and
          // `NCF` and `RNC/Cédula` are Dominican terms on a product sold across the region and the
          // United States: a reader in São Paulo or Miami got a column heading meaning nothing.
          const header = [
            'invoices.export.document',
            'invoices.export.fiscal_document_number',
            'invoices.export.document_type',
            'invoices.export.customer',
            'invoices.export.tax_id',
            'invoices.export.issue_date',
            'invoices.export.due_date',
            'invoices.export.taxed',
            'invoices.export.exempt',
            'invoices.export.tax',
            'invoices.export.total',
            'invoices.export.balance',
            'invoices.export.currency',
            'invoices.export.status',
            'branches.picker.label',
          ].map((key) => this.translate.instant(key) as string);

          const rows: CsvValue[][] = [
            header,
            ...result.items.map((invoice) => [
              invoice.invoiceNumber,
              invoice.fiscalNumber ?? '',
              invoice.fiscalDocumentType ?? '',
              invoice.customerName,
              invoice.customerTaxId ?? '',
              invoice.issueDate,
              invoice.dueDate,
              // Raw numbers, never locale-formatted: a formatted amount is text, and text does
              // not add up in the spreadsheet the reader opens it in.
              invoice.taxedTotal,
              invoice.exemptTotal,
              invoice.tax,
              invoice.total,
              invoice.balance,
              invoice.currencyCode,
              // As the list shows it, not the stored code («Pending», «Draft») — QA R3-M05.
              this.translate.instant(invoiceStanding(invoice).key) as string,
              this.branches.label(invoice.branchId) ?? '',
            ]),
          ];

          downloadCsv(
            reportFilename(this.translate.instant('invoices.export.invoices'), this.today),
            toCsv(rows, { locale: this.translate.getCurrentLang() }),
          );

          this.notificationService.showSuccess(
            result.total > result.items.length
              ? this.translate.instant('invoices.export.exported_exported_total_invoices_narrow_filter', {
                  exported: result.items.length,
                  total: result.total,
                })
              : this.translate.instant('invoices.export.export_complete'),
          );
        },
        error: () => this.notificationService.showError('invoices.list.list_could_not_exported'),
      });
  }

  /** «Registrar cobro» from the row: an issued invoice that still has something owed. */
  canCollect(invoice: Invoice): boolean {
    return ['Pending', 'Partially Paid'].includes(invoice.status) && Number(invoice.balance ?? 0) > 0;
  }
}
