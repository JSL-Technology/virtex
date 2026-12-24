import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Consent, composeKey } from '@virtex/shared/types';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { CountryPackService } from '../../../../core/api/country-pack.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { AuthService } from '../../../../core/services/auth';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { NotificationService } from '../../../../core/services/notification';
import { VxAuthorityMessageComponent } from '../../../../shared/components/authority-message';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { saveFile } from '../../../../core/files/browser-files';
import { FiscalDocumentTypeView, FiscalSettingsService, NumberVoid, VoidableNumbers, VoidableStretch, fiscalDocumentTypeLabel } from '../../data/fiscal-settings.service';

/**
 * The authorised numbers no document carries: declaring to the authority that none ever will, and
 * what it answered to each declaration (QA-15).
 *
 * The product could declare them and no screen offered it, so the numbers of a retired range stayed
 * unexplained gaps in the sequence. It is confirmed in a dialog that names the first and the last
 * one and what the company is left with, because closing them is for good: they are never issued
 * again, whatever the authority answers.
 */
@Component({
  selector: 'vx-unused-numbers-card',
  standalone: true,
  imports: [NonePipe, TranslateModule, ...FORMAT_PIPES, VxAuthorityMessageComponent, VxBadgeComponent, VxDialogComponent, ConsentDirective, HasPermissionDirective],
  templateUrl: './unused-numbers-card.component.html',
  styleUrls: ['./unused-numbers-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnusedNumbersCardComponent implements OnInit {
  private readonly api = inject(FiscalSettingsService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly countryPack = inject(CountryPackService);
  private readonly destroyRef = inject(DestroyRef);

  /** The market's document types, for their names and the form of their numbers. */
  readonly documentTypes = input<FiscalDocumentTypeView[]>([]);
  /** Numbers were closed: whatever shows the ranges should be read again. */
  readonly changed = output<void>();

  protected readonly k = composeKey;
  protected readonly authority = computed(() => this.countryPack.pack()?.fiscalAuthority ?? '—');
  /** Null until read, and in a market whose authority takes no such declaration: nothing is shown. */
  protected readonly voidable = signal<VoidableNumbers | null>(null);
  protected readonly declarations = signal<NumberVoid[]>([]);

  /** The stretch being confirmed; null while the dialog is closed. */
  protected readonly closing = signal<VoidableStretch | null>(null);
  /** The last number to close, as typed; null while it is empty. */
  protected readonly last = signal<number | null>(null);
  protected readonly understood = signal(false);
  /** The person asked to go on: what is missing is said from then on. */
  protected readonly checked = signal(false);
  /** What is being sent: a stretch from the dialog, or a declaration sent again. */
  protected readonly busy = signal<string | null>(null);

  protected readonly lastInvalid = computed(() => {
    const stretch = this.closing();
    const last = this.last();
    return !stretch || last === null || !Number.isSafeInteger(last) || last < stretch.from || last > stretch.to;
  });
  protected readonly count = computed(() => (this.lastInvalid() ? 0 : (this.last() as number) - (this.closing() as VoidableStretch).from + 1));
  /** Nothing of the range in force would be left to issue from. */
  protected readonly leavesNone = computed(() => {
    const stretch = this.closing();
    return !!stretch && stretch.inForce && stretch.origin === 'UNISSUED' && this.last() === stretch.to;
  });

  ngOnInit(): void {
    if (!this.auth.hasPermissions(['invoices:view'])) return;
    this.load();
  }

  load(): void {
    this.api
      .voidableNumbers()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (numbers) => {
          this.voidable.set(numbers);
          if (numbers) this.loadDeclarations();
        },
        error: () => this.voidable.set(null),
      });
  }

  protected typeLabel(code: string): string {
    return fiscalDocumentTypeLabel(this.documentTypes(), code);
  }

  /** Why the numbers are unused, as the list says it. */
  protected originKey(stretch: VoidableStretch): string {
    if (stretch.origin === 'RELEASED') return 'settings.fiscal.unused.origin_released';
    if (stretch.origin === 'RECOVERED') return 'settings.fiscal.unused.origin_recovered';
    return stretch.inForce ? 'settings.fiscal.unused.origin_in_force' : 'settings.fiscal.unused.origin_retired';
  }

  protected toneOf(status: NumberVoid['status']): 'ok' | 'warning' | 'danger' | 'neutral' {
    switch (status) {
      case 'ACCEPTED':
        return 'ok';
      case 'REJECTED':
      case 'ERROR':
        return 'danger';
      case 'SENT':
        return 'neutral';
      default:
        return 'warning';
    }
  }

  /** A number of the stretch as its authority writes it (`E31##########`), or bare where its type states no form. */
  protected written(stretch: VoidableStretch, sequence: number | null): string {
    if (sequence === stretch.to) return stretch.lastNumber;
    const mask = this.documentTypes().find((type) => type.code === stretch.documentType)?.sequenceFormat;
    const digits = mask?.match(/#+$/)?.[0].length ?? 0;
    return sequence === null ? '—' : mask && digits ? mask.slice(0, -digits) + String(sequence).padStart(digits, '0') : String(sequence);
  }

  protected ask(stretch: VoidableStretch): void {
    // The whole stretch is what is left over, except in a range in force: there it is everything
    // the company has to issue from, so how far to go is asked instead of proposed.
    this.last.set(stretch.inForce && stretch.origin === 'UNISSUED' ? null : stretch.to);
    this.understood.set(false);
    this.checked.set(false);
    this.closing.set(stretch);
  }

  protected close(): void {
    this.closing.set(null);
  }

  protected write(value: string): void {
    this.last.set(value.trim() === '' ? null : Number(value));
  }

  protected confirm(stretch: VoidableStretch, asked: Consent<'close_unused_numbers'>): void {
    if (this.busy()) return;
    this.checked.set(true);
    if (this.lastInvalid() || !this.understood()) return;
    this.send({ type: stretch.documentType, from: stretch.from, to: this.last() as number }, 'dialog', asked);
  }

  /** Declare again a stretch closed here that the authority has yet to take. */
  protected async resend(declaration: NumberVoid): Promise<void> {
    if (this.busy()) return;
    const asked = await this.consequences.ask('declare_numbers_again', { first: declaration.firstNumber, last: declaration.lastNumber, authority: this.authority() });
    if (!asked || this.busy()) return;
    this.send({ type: declaration.documentType, from: Number(declaration.sequenceFrom), to: Number(declaration.sequenceTo) }, declaration.id, asked);
  }

  protected download(declaration: NumberVoid): void {
    this.api
      .downloadDeclaration(declaration.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => saveFile({ blob, fileName: `${declaration.firstNumber}-${declaration.lastNumber}.xml` }),
        error: (error) => this.notifications.showHttpError(error, 'settings.fiscal.unused.download_failed'),
      });
  }

  private send(request: { type: string; from: number; to: number }, what: string, asked: Consent<'close_unused_numbers' | 'declare_numbers_again'>): void {
    this.busy.set(what);
    this.api
      .voidNumbers(request, asked)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (declaration) => {
          this.busy.set(null);
          this.close();
          this.say(declaration);
          this.load();
          this.changed.emit();
        },
        error: (error) => {
          this.busy.set(null);
          this.notifications.showHttpError(error, 'settings.fiscal.unused.failed');
        },
      });
  }

  /** The numbers are closed in every case; what differs is what the authority said. */
  private say({ status }: NumberVoid): void {
    const params = { authority: this.authority() };
    switch (status) {
      case 'ACCEPTED':
      case 'SENT':
        return this.notifications.showSuccess('settings.fiscal.unused.declared', params);
      case 'ACCEPTED_WITH_OBSERVATIONS':
        return this.notifications.showWarning('settings.fiscal.unused.declared_in_part', params);
      case 'REJECTED':
      case 'ERROR':
        return this.notifications.showError('settings.fiscal.unused.not_declared', params);
      default:
        return this.notifications.showWarning('settings.fiscal.unused.declared_later', params);
    }
  }

  private loadDeclarations(): void {
    this.api
      .numberVoids()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => this.declarations.set(rows),
        error: (error) => this.notifications.showHttpError(error, 'settings.fiscal.unused.load_failed'),
      });
  }
}
