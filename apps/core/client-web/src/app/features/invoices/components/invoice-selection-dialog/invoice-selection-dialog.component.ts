import { Component, ChangeDetectionStrategy, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule, Search, X } from 'lucide-angular';
import { InvoicesService, Invoice } from '../../../../core/services/invoices';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxSpinnerComponent, VxEmptyStateComponent, VxErrorStateComponent } from '../../../../shared/components/feedback';
import { VX_SORT, sortable } from '../../../../shared/components/sort';
import { refreshable } from '../../../../core/http/reads/refreshable';

@Component({
  selector: 'app-invoice-selection-dialog',
  standalone: true,
  imports: [VxErrorStateComponent, ...VX_SORT,
    CommonModule,
    FormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    VxDialogComponent,
    VxAmountComponent,
    VxSpinnerComponent,
    VxEmptyStateComponent,
    ...VX_FORM_A11Y,
  ],
  templateUrl: './invoice-selection-dialog.component.html',
  styleUrls: ['./invoice-selection-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceSelectionDialogComponent {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.invoices());
  private readonly invoicesService = inject(InvoicesService);

  protected readonly SearchIcon = Search;
  protected readonly CloseIcon = X;

  readonly searchTerm = signal('');
  readonly isOpen = signal(false);
  private readonly onSelect = signal<((invoice: Invoice) => void) | null>(null);
  /** The search is the server's, over every invoice, not over the page that happened to be loaded. */
  protected readonly invoicesRead = refreshable(() => this.invoicesService.getInvoices({ limit: 50, search: this.searchTerm().trim() || undefined }));
  readonly invoices = computed<Invoice[]>(() => this.invoicesRead.value()?.items ?? []);

  onSearch(term: string): void {
    this.searchTerm.set(term);
    this.invoicesRead.loadSoon();
  }

  open(callback: (invoice: Invoice) => void): void {
    // The callback itself. It stored `() => callback`, so choosing an invoice called a function that
    // merely RETURNED the callback: «Copiar de» never copied anything (QA A-09).
    this.onSelect.set(callback);
    this.isOpen.set(true);
    // Asked when it opens, and every time: an invoice issued a minute ago must be offered, and
    // «Nueva factura» does not pay for fifty invoices it will almost never show.
    this.invoicesRead.load();
  }

  close(): void {
    this.isOpen.set(false);
  }

  selectInvoice(invoice: Invoice): void {
    const callback = this.onSelect();
    this.close();
    if (callback) callback(invoice);
  }
}
