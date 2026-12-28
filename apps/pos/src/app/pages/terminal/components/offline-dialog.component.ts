import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { DAY_MS } from '@virtex/shared/formats';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import { DocumentsService } from '../../../core/documents.service';
import type { DuplicatedSale, PosSale } from '../../../core/pos-api.service';
import { ToastService } from '../../../core/toast.service';
import {
  CONTINGENCY_REFERENCE_MAX,
  OfflineTillStore,
} from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';
import { MomentFieldComponent } from './moment-field.component';
import { ReturnDialogComponent } from './return-dialog.component';

/** The shortest reason the server takes. */
const MIN_REASON = 3;

/**
 * What the till did without the server, and what it needs to go on: the sales not handed over yet,
 * each with why it was refused; the purchases that ended up recorded twice; and the contingency an
 * electronic issuer prints on paper under.
 *
 * - **Cut off, with no contingency known.** The cashier records the reference of the one declared
 *   to the authority; the till sells on paper from then on, for as long as a contingency lasts.
 * - **Back, with sales the server refuses for want of it.** Whoever may register it in the back
 *   office does so here, with the hour and the reference the till kept; anyone else is told whom
 *   to ask and with what.
 */
@Component({
  selector: 'pos-offline-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, DialogComponent, MomentFieldComponent, ReturnDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './offline-dialog.component.html',
  styleUrl: './offline-dialog.component.scss',
})
export class OfflineDialogComponent {
  protected readonly till = inject(TillStore);
  protected readonly offline = inject(OfflineTillStore);
  protected readonly auth = inject(AuthService);
  private readonly documents = inject(DocumentsService);
  private readonly toast = inject(ToastService);
  readonly closed = output<void>();

  protected readonly referenceMax = CONTINGENCY_REFERENCE_MAX;
  protected readonly missing = computed(() => this.offline.offline() && this.offline.contingencyMissing());

  // ── The cashier's record, while cut off ─────────────────────────────────────
  protected readonly recorded = signal('');
  protected readonly recordChecked = signal(false);

  // ── Registering it with the server ──────────────────────────────────────────
  protected readonly undeclared = this.offline.contingencyUndeclared;
  protected readonly branch = computed(() => {
    const id = this.till.shift()?.branchId;
    const name = this.till.shiftBranchName();
    return id && name ? { id, name } : null;
  });
  protected readonly onlyBranch = signal(false);
  protected readonly reason = signal('');
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal<{ key: string; params: Record<string, unknown> } | null>(null);
  /** What the person typed; until they do, what the till kept. */
  private readonly typedReference = signal<string | null>(null);
  private readonly typedStart = signal<Date | null | undefined>(undefined);
  protected readonly reference = computed(() => this.typedReference() ?? this.undeclared()?.reference ?? '');
  protected readonly startedAt = computed(() => {
    const typed = this.typedStart();
    if (typed !== undefined) return typed;
    const since = this.undeclared()?.since;
    return since ? new Date(since) : null;
  });
  protected readonly reasonMissing = computed(() => this.reason().trim().length < MIN_REASON);
  /** What is wrong with the start, as a key; null when it stands. */
  protected readonly startProblem = computed(() => {
    const at = this.startedAt();
    if (!at || at.getTime() > Date.now()) return 'pos.contingency.moment_invalid';
    const days = this.offline.contingencyTermDays();
    if (days && at.getTime() < Date.now() - days * DAY_MS) return 'pos.contingency.started_too_early';
    const since = this.undeclared()?.since;
    // Declared as starting later, it would leave the first of these sales out.
    return since && at.getTime() > Date.parse(since) ? 'pos.contingency.started_after_sales' : null;
  });

  protected record(): void {
    this.recordChecked.set(true);
    if (!this.recorded().trim()) return;
    void this.offline.attestContingency(this.recorded()).then(() => {
      this.recorded.set('');
      this.recordChecked.set(false);
    });
  }

  protected writeReference(value: string): void {
    this.typedReference.set(value);
  }

  protected writeStart(value: Date | null): void {
    this.typedStart.set(value);
  }

  protected declare(): void {
    if (this.busy()) return;
    this.checked.set(true);
    const startedAt = this.startedAt();
    if (!startedAt || this.startProblem() || this.reasonMissing()) return;
    const branch = this.onlyBranch() ? this.branch() : null;
    const reference = this.reference().trim();
    this.busy.set(true);
    this.failure.set(null);
    this.offline
      .declareContingency({
        scope: branch ? 'PARTIAL' : 'TOTAL',
        ...(branch ? { branchIds: [branch.id] } : {}),
        reason: this.reason().trim(),
        ...(reference ? { authorityReference: reference } : {}),
        startedAt: startedAt.toISOString(),
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.checked.set(false);
          this.reason.set('');
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.failure.set({
            key: this.till.errorKey(error, 'pos.contingency.declare_failed'),
            params: this.till.errorParams(error),
          });
        },
      });
  }

  // ── Recorded twice ──────────────────────────────────────────────────────────
  /** The online sale being returned: the one whose comprobante no customer has. */
  protected readonly returning = signal<PosSale | null>(null);
  protected readonly opening = signal<string | null>(null);

  protected giveBack({ online }: DuplicatedSale): void {
    if (this.opening()) return;
    this.opening.set(online.id);
    void this.offline
      .sale(online.id)
      .then((sale) => this.returning.set(sale))
      .catch((error: unknown) => this.toast.error(this.till.errorKey(error, 'pos.journal.error')))
      .finally(() => this.opening.set(null));
  }

  protected returned(): void {
    this.returning.set(null);
    void this.offline.loadDuplicates();
  }

  protected print(sale: PosSale): void {
    void this.documents.printReceipt(sale);
  }
}
