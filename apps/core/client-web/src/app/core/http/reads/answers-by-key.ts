import { DestroyRef, inject, signal, untracked } from '@angular/core';
import { Observable, Subscription } from 'rxjs';

/** What a screen knows of each of several things: the stock of every line's product, its units. */
export interface AnswersByKey<K, T> {
  /** What was answered about this one; `undefined` while nobody knows. Whoever reads it follows it. */
  of(about: K): T | undefined;
  /** Asks about this one, again if it was already known: what there was stays until it answers. */
  ask(about: K, then?: (value: T) => void): void;
  /** Asks only if it is neither known nor on its way. `then` runs once it is known, now or later. */
  ensure(about: K, then?: (value: T) => void): void;
  /** What a document already said of it. */
  set(about: K, value: T): void;
}

/**
 * The reads a screen makes of one thing per line. Call from an injection context.
 *
 * Each answer is filed under what it was asked about, so a late one cannot land on a line that
 * meanwhile changed its product: that line looks under another name. They used to be filed under the
 * number of the line, and comparing on arrival what the line said by then was up to each form: the
 * adjustment did, the transfer did not (audit 2026-12-27, FU-48).
 *
 * One that fails leaves that one unknown and the rest of the screen working; the window's notice
 * says what could not be read. For the one read a screen, or a panel, is about: `refreshable`.
 */
export function answersByKey<K, T>(source: (about: K) => Observable<T>, nameOf: (about: K) => string): AnswersByKey<K, T> {
  const known = signal<ReadonlyMap<string, T>>(new Map());
  const asking = new Map<string, Subscription>();
  const waiting = new Map<string, Array<(value: T) => void>>();
  inject(DestroyRef).onDestroy(() => asking.forEach((request) => request.unsubscribe()));

  const forget = (name: string) => {
    asking.get(name)?.unsubscribe();
    asking.delete(name);
  };

  const ask = (about: K, then?: (value: T) => void) => {
    const name = nameOf(about);
    if (then) waiting.set(name, [...(waiting.get(name) ?? []), then]);
    forget(name);
    // An answer that was already here comes before `subscribe` returns.
    const request = new Subscription();
    asking.set(name, request);
    request.add(
      untracked(() =>
        source(about).subscribe({
          next: (value) => {
            known.update((all) => new Map(all).set(name, value));
            const told = waiting.get(name) ?? [];
            waiting.delete(name);
            told.forEach((tell) => tell(value));
          },
          error: () => {
            waiting.delete(name);
            asking.delete(name);
          },
          complete: () => asking.delete(name),
        }),
      ),
    );
  };

  return {
    of: (about) => known().get(nameOf(about)),
    ask,
    ensure: (about, then) => {
      const name = nameOf(about);
      const held = untracked(known);
      if (held.has(name)) then?.(held.get(name) as T);
      else if (!asking.has(name)) ask(about, then);
      else if (then) waiting.set(name, [...(waiting.get(name) ?? []), then]);
    },
    set: (about, value) => {
      const name = nameOf(about);
      forget(name);
      waiting.delete(name);
      known.update((all) => new Map(all).set(name, value));
    },
  };
}
