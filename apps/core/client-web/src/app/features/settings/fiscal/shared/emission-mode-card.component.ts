import { AuthService } from '../../../../core/services/auth';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import type { FiscalEmissionMode } from '@virtex/shared/types';
import { InvoicingContext } from '../../../../core/services/invoices';
import { NotificationService } from '../../../../core/services/notification';
import { OrganizationSettingsService } from '../../data/organization-settings.service';
import { VxBadgeComponent } from '../../../../shared/components/badge';

/** One choice of the emission mode, as the card presents it. */
interface EmissionModeChoice {
  value: FiscalEmissionMode;
  titleKey: string;
  descriptionKey: string;
}

/**
 * How the company issues its fiscal documents, and what it can issue today — in any market.
 *
 * The mode (traditional, electronic or both) is offered only where the market has both kinds of
 * document, which the server says (`InvoicingContext.emissionModeApplies`): the Dominican Republic
 * today, any other market whose catalogue declares traditional types tomorrow. Everywhere, the card
 * says what the invoice form will let the company issue right now and, when nothing, what is
 * missing — the same answer the form and the issue itself use.
 */
@Component({
  selector: 'vx-emission-mode-card',
  standalone: true,
  imports: [TranslateModule, VxBadgeComponent],
  templateUrl: './emission-mode-card.component.html',
  styleUrls: ['./emission-mode-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmissionModeCardComponent {
  private readonly organizationSettings = inject(OrganizationSettingsService);
  private readonly notifications = inject(NotificationService);

  /** What the invoice form will offer, as the server computes it. */
  readonly context = input<InvoicingContext | null>(null);
  private readonly auth = inject(AuthService);
  /** Shown, not changeable: the mode is a setting of the company, and that is the permission its route asks for. */
  protected readonly readonly = computed(() => !this.auth.hasPermissions(['settings:edit_company']));
  /** The mode was saved: whatever depends on it should be read again. */
  readonly changed = output<void>();

  /**
   * The mode, from the context the card already gets, and what was just chosen until the context is
   * read again. It used to be asked of the company's settings, which only who may change them may read:
   * everybody else got a refusal, and saw «both» as if it were the company's choice (auditoría V-06).
   */
  readonly mode = linkedSignal<FiscalEmissionMode | null>(() => this.context()?.emissionMode ?? null);
  readonly saving = signal(false);
  /**
   * Whether the company takes the dispensations its authority grants from a filing (R-19): the 607
   * and 608 of a company that issues only e-CF, in the Dominican Republic. Off, every filing is owed.
   * From the same context as the mode, and for the same reason: whoever may only look sees it too.
   */
  readonly applyDispensations = linkedSignal<boolean>(() => this.context()?.appliesReturnDispensations !== false);

  readonly choices: EmissionModeChoice[] = [
    { value: 'BOTH', titleKey: 'settings.fiscal.mode.both_title', descriptionKey: 'settings.fiscal.mode.both_description' },
    {
      value: 'ELECTRONIC',
      titleKey: 'settings.fiscal.mode.electronic_title',
      descriptionKey: 'settings.fiscal.mode.electronic_description',
    },
    {
      value: 'TRADITIONAL',
      titleKey: 'settings.fiscal.mode.traditional_title',
      descriptionKey: 'settings.fiscal.mode.traditional_description',
    },
  ];

  /** The market has both kinds: the mode means something here. */
  readonly applies = computed(() => this.context()?.emissionModeApplies === true);
  readonly authority = computed(() => this.context()?.fiscalAuthority ?? '—');
  readonly issuableNow = computed(() => (this.context()?.fiscalDocumentTypes ?? []).filter((t) => t.issuable));
  /** The market issues fiscal documents at all; elsewhere there is nothing to summarise. */
  readonly hasTypes = computed(() => (this.context()?.fiscalDocumentTypes ?? []).length > 0);

  /** Take or decline the authority's filing dispensations. Saved at once, like the mode. */
  setDispensations(apply: boolean): void {
    if (apply === this.applyDispensations() || this.saving()) return;
    this.applyDispensations.set(apply);
    this.saving.set(true);
    this.organizationSettings.update('fiscal', { fields: { returnDispensations: apply ? 'APPLY' : 'IGNORE' } }).subscribe({
      next: () => {
        this.saving.set(false);
        this.changed.emit();
        this.notifications.showSuccess('settings.fiscal.dispensations.saved');
      },
      error: (err) => {
        this.applyDispensations.set(!apply);
        this.saving.set(false);
        this.notifications.showHttpError(err, 'settings.fiscal.dispensations.save_failed');
      },
    });
  }

  /** Change how the company issues. Saved at once: it is one choice, not a form. */
  select(mode: FiscalEmissionMode): void {
    if (mode === this.mode() || this.saving()) return;
    const previous = this.mode();
    this.mode.set(mode);
    this.saving.set(true);
    this.organizationSettings.update('fiscal', { fields: { fiscalEmissionMode: mode } }).subscribe({
      next: () => {
        this.saving.set(false);
        this.changed.emit();
        this.notifications.showSuccess('settings.fiscal.mode.saved');
      },
      error: (err) => {
        this.mode.set(previous);
        this.saving.set(false);
        this.notifications.showHttpError(err, 'settings.fiscal.mode.save_failed');
      },
    });
  }
}
