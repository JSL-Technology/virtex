import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, debounceTime, map, of, switchMap } from 'rxjs';
import { AccountsPayableService, VendorBillQuote, VendorBillQuoteRequest } from '../../../core/services/accounts-payable';

/** Long enough not to ask at every keystroke, short enough to answer before the next field. */
const TYPING_PAUSE_MS = 300;

/**
 * What the server would record the bill with, kept up with what is being typed (QA-10, QA-11).
 *
 * The form asks after each change and shows the answer: the tax, what must be withheld and by which
 * norm, the total. A new question cancels the one in flight, so an old answer never lands on newer
 * figures, and `fresh` says whether what is shown is the answer to what is on the screen.
 */
@Injectable()
export class BillQuoteStore {
  private readonly api = inject(AccountsPayableService);
  private readonly questions = new Subject<{ key: string; request: VendorBillQuoteRequest }>();
  private readonly asked = signal<string | null>(null);
  private readonly answered = signal<{ key: string; failed: boolean } | null>(null);
  private readonly latest = signal<VendorBillQuote | null>(null);

  /** The last answer. It stays while the next one is on its way, so the figures do not blink to zero. */
  readonly quote = this.latest.asReadonly();
  /** The last answer is to the bill as it is on the screen. */
  readonly fresh = computed(() => this.asked() !== null && this.answered()?.key === this.asked() && !this.answered()?.failed);
  /** The server could not say; the bill can be saved all the same, and is computed then. */
  readonly failed = computed(() => this.answered()?.failed === true && this.answered()?.key === this.asked());
  readonly pending = computed(() => this.asked() !== null && this.answered()?.key !== this.asked());

  constructor() {
    this.questions
      .pipe(
        debounceTime(TYPING_PAUSE_MS),
        switchMap(({ key, request }) =>
          this.api.quoteBill(request).pipe(
            map((quote) => ({ key, quote: quote as VendorBillQuote | null })),
            catchError(() => of({ key, quote: null })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ key, quote }) => {
        if (quote) this.latest.set(quote);
        this.answered.set({ key, failed: !quote });
      });
  }

  /** Ask about the bill as it stands; the same question twice is asked once. */
  ask(request: VendorBillQuoteRequest | null): void {
    if (!request) return;
    const key = JSON.stringify(request);
    if (key === this.asked()) return;
    this.asked.set(key);
    this.questions.next({ key, request });
  }
}
