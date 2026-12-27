import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { composeKey } from '@virtex/shared/types';
import { FORMAT_PIPES, FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { Subscription, firstValueFrom } from 'rxjs';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { NotificationService } from '../../../../core/services/notification';
import { VxAuthorityMessageComponent } from '../../../../shared/components/authority-message';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxPagerComponent } from '../../../../shared/components/pager';
import { VxTab, VxTabsComponent } from '../../../../shared/components/tabs';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { submissionTone } from '../../../../shared/fiscal/submission-status';
import { Contingency, FiscalContingencyService, PaperDocument, PaperDocumentPage, ReplacementBatch, ReplacementState } from '../../data/fiscal-contingency.service';
import { FiscalDocumentTypeView, fiscalDocumentTypeLabel } from '../../data/fiscal-settings.service';

const PAGE_SIZE = 25;
/** How many are replaced per request: each is numbered and checked there, so an answer takes seconds. */
const BATCH = 20;
const STATES: readonly ReplacementState[] = ['PENDING', 'IN_PROCESS', 'ATTENTION', 'REPLACED'];
/** Which ones to show first: what someone has to act on. */
const FIRST: readonly ReplacementState[] = ['ATTENTION', 'PENDING', 'IN_PROCESS', 'REPLACED'];

/** What replacing them all has done so far. */
interface Run {
  total: number;
  done: number;
  replaced: number;
  failed: ReplacementBatch['failed'];
  running: boolean;
}

/**
 * The documents issued on paper under one contingency, and the electronic one that replaces each
 * (R-03; in the Dominican Republic, Decreto 587-24, art. 41).
 *
 * They are replaced one at a time or all in a row; the row is asked for in batches, so it can be
 * watched and stopped, and one that cannot be replaced says why without stopping the others. The
 * paper document stays as it is all along: what is corrected and sent again is the electronic one.
 */
@Component({
  selector: 'vx-contingency-documents',
  standalone: true,
  imports: [NonePipe, TranslateModule, ...FORMAT_PIPES, RouterLink, HasPermissionDirective, VxAuthorityMessageComponent, VxBadgeComponent, VxPagerComponent, VxTabsComponent],
  templateUrl: './contingency-documents.component.html',
  styleUrls: ['./contingency-documents.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContingencyDocumentsComponent {
  private readonly api = inject(FiscalContingencyService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly format = inject(FormatService);
  private readonly destroyRef = inject(DestroyRef);

  readonly contingency = input.required<Contingency>();
  readonly authority = input.required<string>();
  readonly documentTypes = input<FiscalDocumentTypeView[]>([]);
  /** A document moved from one state to another: the counts elsewhere should be read again. */
  readonly changed = output<void>();

  protected readonly k = composeKey;
  protected readonly tone = submissionTone;
  protected readonly pageSize = PAGE_SIZE;
  protected readonly page = signal<PaperDocumentPage | null>(null);
  protected readonly number = signal(1);
  protected readonly state = signal<string>('PENDING');
  protected readonly failed = signal(false);
  /** The document being replaced or sent again. */
  protected readonly busy = signal<string | null>(null);
  protected readonly run = signal<Run | null>(null);
  protected readonly working = computed(() => this.busy() !== null || this.run()?.running === true);

  protected readonly tabs = computed<VxTab[]>(() =>
    STATES.map((state) => ({
      id: state,
      labelKey: composeKey('settings.fiscal.contingency.state', state),
      badge: this.page()?.counts[state] ?? 0,
      badgeTone: state === 'ATTENTION' && this.page()?.counts[state] ? 'danger' : 'neutral',
    })),
  );
  protected readonly total = computed(() => this.page()?.counts[this.state() as ReplacementState] ?? 0);
  protected readonly pending = computed(() => this.page()?.counts.PENDING ?? 0);

  private loading?: Subscription;
  private left = false;
  private readonly contingencyId = computed(() => this.contingency().id);

  constructor() {
    effect(() => {
      this.contingencyId();
      untracked(() => {
        const { attention, pending, inProcess } = this.contingency();
        const counts: Record<ReplacementState, number> = { ATTENTION: attention, PENDING: pending, IN_PROCESS: inProcess, REPLACED: 1 };
        this.page.set(null);
        this.stop();
        this.run.set(null);
        this.show(FIRST.find((state) => counts[state] > 0) as ReplacementState);
      });
    });
    this.destroyRef.onDestroy(() => {
      this.left = true;
      this.loading?.unsubscribe();
      this.stop();
    });
  }

  protected show(state: string): void {
    this.state.set(state);
    this.number.set(1);
    this.load();
  }

  protected go(page: number): void {
    this.number.set(page);
    this.load();
  }

  protected load(): void {
    this.loading?.unsubscribe();
    this.loading = this.api
      .documents({ contingencyId: this.contingencyId(), state: this.state() as ReplacementState, limit: PAGE_SIZE, offset: (this.number() - 1) * PAGE_SIZE })
      .subscribe({
        next: (page) => {
          this.failed.set(false);
          this.page.set(page);
          // The last one of a page was replaced: step back rather than show an empty one.
          if (page.items.length === 0 && this.number() > 1) this.go(this.number() - 1);
        },
        error: () => this.failed.set(true),
      });
  }

  protected typeLabel(code: string): string {
    return fiscalDocumentTypeLabel(this.documentTypes(), code);
  }

  /** Where the document is seen and what is wrong with it corrected; a till's ticket has no page of its own. */
  protected linkOf(document: PaperDocument): string[] | null {
    if (document.invoiceId) return ['/invoices', document.invoiceId];
    if (document.vendorBillId) return ['/accounts-payable', document.vendorBillId];
    return null;
  }

  /** An invoice's buyer is corrected on its own page, with the document in sight; the rest are sent again here. */
  protected reissuable(document: PaperDocument): boolean {
    return !document.invoiceId && !!document.replacement?.cause;
  }

  protected toneOf(document: PaperDocument): VxTone {
    return document.replacement ? submissionTone(document.replacement.status) : 'neutral';
  }

  protected idOf(document: PaperDocument): string {
    return document.invoiceId ?? document.posSaleId ?? document.posSaleReturnId ?? (document.vendorBillId as string);
  }

  protected async replace(document: PaperDocument): Promise<void> {
    if (this.working()) return;
    const asked = await this.consequences.ask('replace_paper_document', { number: document.fiscalNumber, authority: this.authority() });
    if (!asked || this.working()) return;
    this.busy.set(this.idOf(document));
    this.api
      .replace(document, asked)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ fiscalNumber }) => {
          this.notifications.showSuccess('settings.fiscal.contingency.document_replaced', { number: document.fiscalNumber, replacement: fiscalNumber ?? '—' });
          this.settled();
        },
        error: (error) => {
          this.notifications.showHttpError(error, 'settings.fiscal.contingency.replace_failed');
          this.settled();
        },
      });
  }

  protected async reissue(document: PaperDocument): Promise<void> {
    const replacement = document.replacement;
    if (!replacement || this.working()) return;
    const asked = await this.consequences.ask('reissue_paper_replacement', { number: document.fiscalNumber, authority: this.authority() });
    if (!asked || this.working()) return;
    this.busy.set(this.idOf(document));
    this.api
      .reissue(replacement.submissionId, asked)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ fiscalNumber }) => {
          this.notifications.showSuccess('invoices.detail.rejection.reissued', { number: fiscalNumber ?? '—' });
          this.settled();
        },
        error: (error) => {
          this.notifications.showHttpError(error, 'invoices.detail.rejection.reissue_failed');
          this.settled();
        },
      });
  }

  /** Every pending one, a batch after another, until none is left, someone stops it or a request fails. */
  protected async replaceAll(): Promise<void> {
    if (this.working()) return;
    const total = this.pending();
    const asked = await this.consequences.ask('replace_paper_documents', { count: total, authority: this.authority() });
    if (!asked || this.working()) return;

    const id = this.contingencyId();
    this.run.set({ total, done: 0, replaced: 0, failed: [], running: true });
    let after: string | null = null;
    try {
      do {
        const batch: ReplacementBatch = await firstValueFrom(this.api.replaceSome(id, BATCH, after, asked));
        if (this.left) return;
        if (this.contingencyId() !== id) {
          // Another contingency is on screen: this one goes no further, and what it did is counted.
          this.changed.emit();
          return;
        }
        this.run.update((run) => run && {
          ...run,
          done: run.done + batch.replaced.length + batch.failed.length,
          replaced: run.replaced + batch.replaced.length,
          failed: [...run.failed, ...batch.failed],
        });
        after = batch.next;
      } while (after && this.run()?.running);
    } catch (error) {
      if (this.left) return;
      this.notifications.showHttpError(error, 'settings.fiscal.contingency.replace_failed');
    }
    this.stop();
    this.settled();
  }

  /** The batch being answered is finished; no other is asked for. */
  protected stop(): void {
    this.run.update((run) => run && { ...run, running: false });
  }

  private settled(): void {
    this.busy.set(null);
    this.load();
    this.changed.emit();
  }
}
