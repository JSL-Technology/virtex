import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Landmark, LucideAngularModule, PlusCircle, Trash2 } from 'lucide-angular';

import { ListShellComponent } from '../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { Bank, ReferenceBanksStatus, TreasuryService } from '../../../core/api/treasury.service';
import { CountryNamesService } from '../../../core/i18n/countries';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { CountryNamePipe } from '../../../shared/pipes/country-name.pipe';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * The tenant's bank catalogue: the institutions it deals with.
 *
 * ## What this was
 *
 * First, four invented banks with their real SWIFT codes held in a signal. Then a list deduced
 * from the bank accounts — one row per distinct name typed into them — because the product kept no
 * banks at all: the same bank typed two ways was two banks, and a bank the company pays into
 * without holding an account there could not be recorded.
 *
 * It is a catalogue now (`/treasury/banks`), as a bank directory is in SAP and Odoo: name, BIC,
 * country and local clearing code, kept once. Bank accounts pick their institution from it, and a
 * renamed bank is renamed on every account held there.
 *
 * Where the product ships the regulator's list for the company's country (the Dominican Republic
 * today), the page offers to add the institutions the catalogue lacks: one click instead of typing
 * forty banks, and only BICs an official source confirms. It adds, it never overwrites.
 */
@Component({
  selector: 'app-banks-page',
  standalone: true,
  imports: [VxEmptyStateComponent, CountryNamePipe, ...VX_SORT, RouterLink, HasPermissionDirective, CanOpenDirective, LucideAngularModule, TranslateModule, ListShellComponent, VxBadgeComponent, ...FORMAT_PIPES],
  templateUrl: './banks.page.html',
  styleUrls: ['./banks.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BanksPage implements OnInit {
  private readonly treasury = inject(TreasuryService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly countryNames = inject(CountryNamesService);

  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly DeleteIcon = Trash2;
  protected readonly ImportIcon = Landmark;

  protected readonly banksRead = refreshable(() => this.treasury.listBanks(), { failed: 'masters.banks.load_failed' });
  readonly banks = computed<Bank[]>(() => this.banksRead.value() ?? []);
  readonly busy = signal(false);
  protected readonly referenceRead = refreshable(() => this.treasury.referenceBanks());
  /** What the official list for the company's country would add; null until known or when absent. */
  readonly reference = computed<ReferenceBanksStatus | null>(() => {
    const status = this.referenceRead.value();
    return status === undefined ? null : status.available > 0 ? status : null;
  });
  readonly importing = signal(false);
  /** «República Dominicana», in the reader's language. */
  readonly referenceCountry = computed(() => this.countryNames.nameOf(this.reference()?.country));
  readonly canImport = computed(() => (this.reference()?.missing ?? 0) > 0);

  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.banks());

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.referenceRead.load();
    this.banksRead.load();
  }

  importReference(): void {
    if (this.importing()) return;
    this.importing.set(true);
    this.treasury.importReferenceBanks().subscribe({
      next: (result) => {
        this.importing.set(false);
        if (result.added > 0) {
          this.notifications.showSuccess('masters.banks.reference_imported', {
            count: result.added,
            country: this.countryNames.nameOf(result.country),
          });
        } else {
          this.notifications.showInfo('masters.banks.reference_up_to_date');
        }
        this.load();
      },
      error: (error: unknown) => {
        this.importing.set(false);
        this.notifications.showHttpError(error, 'masters.banks.reference_import_failed');
      },
    });
  }

  /** Refused by the server while an account is held there — the message says to deactivate. */
  async remove(bank: Bank): Promise<void> {
    const consent = await this.consequences.ask('delete_bank', { name: bank.name });
    if (!consent) return;
    this.busy.set(true);
    this.treasury.removeBank(bank.id, consent).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('masters.banks.deleted', { name: bank.name });
        this.load();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'masters.banks.delete_failed');
      },
    });
  }
}
