import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { TAXPAYER_STATE } from '../../../shared/components/taxpayer-state';
import { RegisteredTaxpayerRecord, RegistryOverview, TaxpayerRegistriesService } from '../data/taxpayer-registries.service';

/** One number with everything the registry says and used to say of it, and the way to put its name right. */
@Component({
  selector: 'app-registry-taxpayer',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent],
  templateUrl: './registry-taxpayer.component.html',
  styleUrls: ['./registry-panels.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegistryTaxpayerComponent {
  readonly registry = input.required<RegistryOverview>();
  readonly changed = output<void>();

  private readonly api = inject(TaxpayerRegistriesService);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationService);

  protected readonly states = TAXPAYER_STATE;
  protected readonly typed = signal('');
  protected readonly busy = signal(false);
  protected readonly record = signal<RegisteredTaxpayerRecord | null>(null);
  protected readonly name = signal('');

  /** Two letters is an initial, not a name; the same name is no correction. */
  protected readonly canPropose = computed(() => {
    const name = this.name().trim();
    return !this.busy() && name.length > 2 && name !== this.record()?.entry?.legalName;
  });

  /** Opens a number from somewhere else on the page. */
  open(taxId: string): void {
    this.typed.set(taxId);
    this.find();
  }

  protected find(): void {
    const taxId = this.typed().replace(/[\s.-]/g, '');
    if (!taxId || this.busy()) return;
    this.busy.set(true);
    this.api.taxpayer(this.registry().countryCode, taxId).subscribe({
      next: (record) => {
        this.busy.set(false);
        this.record.set(record);
        this.name.set(record.entry?.legalName ?? '');
      },
      error: (error) => {
        this.busy.set(false);
        this.record.set(null);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_read');
      },
    });
  }

  protected async propose(): Promise<void> {
    const entry = this.record()?.entry;
    if (!entry || !this.canPropose()) return;
    const reason = await this.dialogs.prompt({
      title: 'taxpayer_registry.operator.propose_title',
      message: 'taxpayer_registry.operator.propose_message',
      messageParams: { from: entry.legalName, to: this.name().trim() },
      confirmText: 'taxpayer_registry.operator.propose',
      minLength: 10,
      tooShort: 'taxpayer_registry.operator.reason_too_short',
    });
    if (reason === null) return;
    this.busy.set(true);
    this.api.proposeName(this.registry().countryCode, { taxId: entry.taxId, name: this.name().trim(), reason }).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('taxpayer_registry.operator.proposed');
        this.changed.emit();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }
}
