import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Ban, CalendarCog, CirclePause, CirclePlay, LucideAngularModule } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { DocumentShellComponent } from '../../../shared/components/gestures';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { DialogService } from '../../../core/services/dialog.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { StockLotEventKind, StockLotMovementRow, StockLotTrace, StockService } from '../data/stock.service';
import { stockSourceLink } from '../data/stock-source-routes';
import { LOT_STATUS_TONE } from './lots.page';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { RecordLinkDirective } from '../../../shared/components/record-link';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One lot or serial number, traced (V4): where it came from, where each unit is now, which
 * customers have how much of it, what it was made from and what was made from it, and its history.
 *
 * This is the screen a recall is run from. Holding a lot keeps it out of every sale until it is
 * released; recalling it is final, and leaves on this page the list of customers to call — with
 * their e-mail and phone — and of suppliers to claim from.
 */
@Component({
  selector: 'app-stock-lot-page',
  standalone: true,
  imports: [RecordLinkDirective, NonePipe, RouterLink, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, DocumentShellComponent, HasPermissionDirective],
  templateUrl: './lot.page.html',
  styleUrls: ['../../../shared/styles/document-form.scss', './lot.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockLotPage implements OnInit {
  private readonly stock = inject(StockService);
  private readonly consequences = inject(ConsequencesService);
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly router = inject(Router);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly id = input.required<string>();

  protected readonly HoldIcon = CirclePause;
  protected readonly ReleaseIcon = CirclePlay;
  protected readonly RecallIcon = Ban;
  protected readonly DatesIcon = CalendarCog;

  readonly trace = signal<StockLotTrace | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  readonly lot = computed(() => this.trace()?.lot ?? null);
  readonly tone = computed(() => LOT_STATUS_TONE[this.lot()?.status ?? 'ACTIVE']);
  readonly serial = computed(() => this.lot()?.trackingMethod === 'SERIAL_NUMBER');
  readonly canHold = computed(() => this.lot()?.status === 'ACTIVE');
  readonly canRelease = computed(() => this.lot()?.status === 'QUARANTINE');
  readonly canRecall = computed(() => !!this.lot() && this.lot()!.status !== 'RECALLED');
  readonly onHand = computed(() => (this.trace()?.balances ?? []).reduce((sum, row) => sum + Number(row.quantity), 0));

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.stock.lot(this.id()).subscribe({
      next: (trace) => {
        this.show(trace);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'inventory.lots.load_one_failed'));
        this.loading.set(false);
      },
    });
  }

  async hold(): Promise<void> {
    const consent = await this.consequences.ask('quarantine_lot', this.named());
    if (consent) this.run(this.stock.quarantineLot(this.id(), consent), 'inventory.lots.held', 'inventory.lots.hold_failed');
  }

  async release(): Promise<void> {
    const consent = await this.consequences.ask('release_lot', this.named());
    if (consent) this.run(this.stock.releaseLot(this.id(), consent), 'inventory.lots.released', 'inventory.lots.release_failed');
  }

  async recall(): Promise<void> {
    const consent = await this.consequences.ask('recall_lot', this.named());
    if (consent) this.run(this.stock.recallLot(this.id(), consent), 'inventory.lots.recalled', 'inventory.lots.recall_failed');
  }

  /** Correct the expiry printed on the goods when it was typed wrong: with a reason, kept in the history. */
  async correctDates(): Promise<void> {
    const lot = this.lot();
    if (!lot) return;
    const expiry = await this.dialog.prompt({
      title: 'inventory.lots.correct_title',
      message: 'inventory.lots.correct_expiry_message',
      messageParams: { code: lot.code, expiry: lot.expiryDate ?? '—' },
      placeholder: 'inventory.lots.date_placeholder',
      minLength: 10,
      tooShort: 'inventory.lots.date_invalid',
    });
    if (!expiry) return;
    const expiryDate = expiry.trim();
    if (!DATE_PATTERN.test(expiryDate)) {
      this.notifications.showError('inventory.lots.date_invalid');
      return;
    }
    const reason = await this.dialog.prompt({
      title: 'inventory.lots.correct_title',
      message: 'inventory.lots.correct_reason_message',
      messageParams: this.named(),
      placeholder: 'inventory.lots.reason',
      minLength: 3,
      tooShort: 'dialog.prompt.reason_too_short',
      tooShortParams: { count: 3 },
    });
    if (!reason) return;
    this.run(this.stock.correctLot(this.id(), { reason, expiryDate }), 'inventory.lots.corrected', 'inventory.lots.correct_failed');
  }

  protected documentLink(row: StockLotMovementRow): string | null {
    const link = stockSourceLink(row.sourceType, row.sourceId);
    return link ? this.organization.urlFor(link) : null;
  }

  protected movementTypeKey(type: string): string {
    return `inventory.movements.type.${type.toLowerCase()}`;
  }

  protected eventKey(kind: StockLotEventKind): string {
    return `inventory.lots.event.${kind.toLowerCase()}`;
  }

  protected statusKey(status: string): string {
    return `inventory.lots.status.${status.toLowerCase()}`;
  }

  goToList(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/inventory/lots'));
  }

  private show(trace: StockLotTrace): void {
    this.trace.set(trace);
    this.tab?.setTitle(trace.lot.code);
  }

  /** What the questions name: this lot, of this product. */
  private named(): { code: string; product: string } {
    const lot = this.lot();
    return { code: lot?.code ?? '', product: lot?.productName ?? '' };
  }

  private run(request: ReturnType<StockService['lot']>, done: string, failed: string): void {
    this.busy.set(true);
    request.subscribe({
      next: (trace) => {
        this.busy.set(false);
        this.show(trace);
        this.notifications.showSuccess(done, { code: trace.lot.code });
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, failed);
      },
    });
  }
}
