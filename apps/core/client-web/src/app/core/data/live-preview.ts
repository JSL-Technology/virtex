import { DestroyRef, Signal, computed, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, catchError, debounceTime, map, merge, of, switchMap } from 'rxjs';

/**
 * Where a live figure — a document's totals while it is being composed — stands.
 *
 * - `idle`: the form is not yet complete enough to ask (no customer, no line).
 * - `invalid`: a field that enters the price is out of range; asking would be refused.
 * - `pending`: a question is in flight; `previous` is what was on screen before it, shown stale.
 * - `ready`: the server's answer to the latest question.
 * - `failed`: the server refused or could not be reached. The next change asks again.
 */
export type LivePreviewState<T> =
  | { readonly status: 'idle' }
  | { readonly status: 'invalid' }
  | { readonly status: 'pending'; readonly previous: T | null }
  | { readonly status: 'ready'; readonly value: T }
  | { readonly status: 'failed'; readonly error: unknown };

export type LivePreviewHold = 'idle' | 'invalid';

/**
 * A debounced, cancellable server preview that cannot die.
 *
 * ## Why this exists (QA-001)
 *
 * The invoice form piped its preview requests through `switchMap(payload => http(payload))` and
 * handled errors in `subscribe`. In RxJS an error that reaches the subscriber *terminates* the
 * stream: after the first refused preview — a discount of 100 % was enough — no later change was
 * ever priced again, and the panel showed 0.00 for the rest of the session. The error belongs to
 * one question, not to the conversation, so here it is caught on the inner observable and turned
 * into a `failed` state; the outer stream lives as long as the page.
 *
 * ## Ordering guarantees
 *
 * - Every `request`, `show` and `hold` takes a new generation. A question is sent only if it is
 *   still the latest when its debounce ends, and an answer is applied only if it still is when it
 *   arrives — so a form that became incomplete or invalid is never overwritten by figures for an
 *   earlier state of it.
 * - `switchMap` cancels the HTTP call of a superseded question. A `hold` or `show` cancels at once,
 *   through a path that bypasses the debounce.
 */
export class LivePreview<I, T> {
  /** Questions, debounced. */
  private readonly requests = new Subject<{ generation: number; input: I }>();
  /** Cancellations, immediate: a hold must not wait out the debounce to stop a call on the wire. */
  private readonly cancellations = new Subject<null>();
  private readonly current = signal<LivePreviewState<T>>({ status: 'idle' });
  private generation = 0;

  /** The full state, for a template that explains why there are no figures. */
  readonly state: Signal<LivePreviewState<T>> = this.current.asReadonly();

  /** The figures to show: the latest answer, or the previous one while a new one is pending. */
  readonly value: Signal<T | null> = computed(() => {
    const state = this.current();
    if (state.status === 'ready') return state.value;
    if (state.status === 'pending') return state.previous;
    return null;
  });

  readonly pending: Signal<boolean> = computed(() => this.current().status === 'pending');

  constructor(
    fetch: (input: I) => Observable<T>,
    destroyRef: DestroyRef,
    debounceMs = 300,
  ) {
    merge(this.requests.pipe(debounceTime(debounceMs)), this.cancellations)
      .pipe(
        switchMap((request) =>
          // A cancellation, or a question superseded while it waited: nothing is sent.
          request === null || request.generation !== this.generation
            ? EMPTY
            : fetch(request.input).pipe(
                map((value): { generation: number; state: LivePreviewState<T> } => ({
                  generation: request.generation,
                  state: { status: 'ready', value },
                })),
                // On the inner observable: one refused question must not end the stream.
                catchError((error: unknown) =>
                  of({ generation: request.generation, state: { status: 'failed', error } as LivePreviewState<T> }),
                ),
              ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe(({ generation, state }) => {
        if (generation === this.generation) this.current.set(state);
      });
  }

  /** Ask for the figures of `input`. Earlier questions still pending are dropped. */
  request(input: I): void {
    const generation = ++this.generation;
    this.current.set({ status: 'pending', previous: this.value() });
    this.requests.next({ generation, input });
  }

  /**
   * Figures known without asking — a saved document's stored totals, which are what the customer
   * was shown and must not be replaced by a recomputation. Any question still pending is dropped.
   */
  show(value: T): void {
    ++this.generation;
    this.current.set({ status: 'ready', value });
    this.cancellations.next(null);
  }

  /** There is nothing to ask, and why. Any question still pending is dropped. */
  hold(reason: LivePreviewHold): void {
    ++this.generation;
    this.current.set({ status: reason });
    this.cancellations.next(null);
  }
}
