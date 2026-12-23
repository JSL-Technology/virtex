import { DestroyRef, Signal, computed, inject, signal, untracked } from '@angular/core';
import { Observable, Subscription } from 'rxjs';

export type ReadState = 'loading' | 'ready' | 'failed';

/** One read a screen shows and can ask for again. */
export interface Refreshable<T> {
  /** The last answer. It stays while a newer one is on its way, and when that one fails. */
  readonly value: Signal<T | undefined>;
  /** `ready` as long as there is an answer to show; `failed` only when there never was one. */
  readonly state: Signal<ReadState>;
  readonly refreshing: Signal<boolean>;
  /** Asks again. A question still on its way is dropped: the last one asked is the one answered. */
  load(): void;
  /** Asks, unless somebody already did. What a panel calls when it appears. */
  ensure(): void;
  /** Asks again, only if somebody had asked: «Actualizar» does not read what no panel is showing. */
  reload(): void;
}

/**
 * A read with its three states, for a panel among others in a screen. Call from an injection context.
 *
 * A home page and a board are made of panels that load on their own, and each one kept its status by
 * hand: a signal for the data, another for the status, an `error` branch that some of them filled
 * with an empty list — which is how «no hay productos con poco stock» came to be said when the
 * question had failed (V-22). The panel asks for its state; the window's notice, which the
 * interceptor feeds, says what is missing.
 */
export function refreshable<T>(source: () => Observable<T>): Refreshable<T> {
  const answer = signal<{ value: T } | null>(null);
  const outcome = signal<'idle' | 'asking' | 'answered' | 'failed'>('idle');
  let asking: Subscription | undefined;
  inject(DestroyRef).onDestroy(() => asking?.unsubscribe());

  const load = () => {
    asking?.unsubscribe();
    outcome.set('asking');
    asking = source().subscribe({
      next: (value) => {
        answer.set({ value });
        outcome.set('answered');
      },
      error: () => outcome.set('failed'),
    });
  };

  return {
    value: computed(() => answer()?.value),
    state: computed(() => (answer() ? 'ready' : outcome() === 'failed' ? 'failed' : 'loading')),
    refreshing: computed(() => outcome() === 'asking'),
    load,
    // Not tracked: a panel asks from an effect, and must not ask again because the answer came.
    ensure: () => {
      if (untracked(outcome) === 'idle') load();
    },
    reload: () => {
      if (untracked(outcome) !== 'idle') load();
    },
  };
}
