import { DestroyRef, Injector, Signal, computed, inject, signal, untracked } from '@angular/core';
import { Observable, Subscription, timer } from 'rxjs';
import { NotificationService } from '../../services/notification';

export type ReadState = 'loading' | 'ready' | 'failed';

/** What a shell, or a panel, needs of a read to draw its states and to ask for it again. */
export interface ScreenRead {
  /** It is being asked, and there is nothing yet to show for it. */
  readonly loading: Signal<boolean>;
  /** What there is on screen stays while it is being asked again. */
  readonly refreshing: Signal<boolean>;
  /** Why there is nothing to show, in the reader's language; `null` while there is. */
  readonly error: Signal<string | null>;
  /** Asks again. A question still on its way is dropped: the last one asked is the one answered. */
  load(): void;
}

/** One read a screen shows and can ask for again. */
export interface Refreshable<T> extends ScreenRead {
  /**
   * The answer to what the screen is asking, and only to that. It stays while the same is asked
   * again, and when asking again fails; as soon as something else is asked there is none.
   */
  readonly value: Signal<T | undefined>;
  /**
   * The last answer, whatever it was for: the pager of a list, which would come and go with every
   * page if it waited for the next one. Never for figures or rows.
   */
  readonly latest: Signal<T | undefined>;
  /** For who draws the three. What nobody has asked for yet is `loading`: a panel asks on appearing. */
  readonly state: Signal<ReadState>;
  /** What came back instead of an answer, for who tells one refusal from another; `null` otherwise. */
  readonly reason: Signal<unknown>;
  /** Asks, unless somebody already did. What a panel calls when it appears. */
  ensure(): void;
  /**
   * Asks once the person stops typing or moving things. What was on its way is dropped at once, and
   * it is `refreshing` from the first key: what is on screen is already not the last word.
   */
  loadSoon(): void;
  /** Asks again, only if somebody had asked: «Actualizar» does not read what no panel is showing. */
  reload(): void;
  /** What an action answered, newer than anything on its way: what was asked before it is dropped. */
  set(value: T): void;
  /**
   * What an action changed of the answer there is: a row that went, one that came. What was on its
   * way was asked before the action, so it is asked again. Nothing happens to somebody else's answer.
   */
  update(change: (value: T) => T): void;
  /** Back to never having asked: the record, or the customer, was cleared. */
  clear(): void;
}

/** How long without a key before what is being typed is asked. */
const PAUSE_MS = 250;

export interface ReadOptions<T> {
  /**
   * What else makes it another question, when `source` has no use for it: the company, which the
   * server knows by the session. One company's answer is not another's.
   */
  readonly about?: () => unknown;
  /** The sentence for a failure the server did not explain. */
  readonly failed?: string;
  /** What else the screen does with an answer: name its tab, fill its form. */
  readonly answered?: (value: T) => void;
  /** What else it does when there is nothing to show: go back to the list. The words are `error`. */
  readonly refused?: (reason: unknown) => void;
  /**
   * In how long to ask again by itself: a report being written, a document its authority has not
   * answered. Nothing, when there is nothing left to wait for. `times` is how many it has already
   * asked by itself since somebody asked. A look that fails does not stop the next one, and with the
   * page out of sight it waits its turn again.
   */
  readonly again?: (value: T, times: number) => number | null | undefined | false;
}

/** A question, as the source asked it. The same object as long as no signal it read has moved. */
interface Question<T> {
  readonly asked: Signal<Observable<T>>;
  readonly as: Observable<T>;
}

/**
 * How a screen reads: one read, its states, and the way to ask for it again. Call from an injection
 * context.
 *
 * ## Why no screen subscribes to a read by itself
 *
 * Every screen kept this by hand, and 143 of 197 let an old answer win (audit 2026-12-27, FU-48):
 * «Cobrada» was asked for, then «Todos», and if the first took longer its rows stayed under the name
 * of the second. Each one also kept its own status: a signal for the data, another for the wait,
 * another for the failure, and an `error` branch that some of them filled with an empty list —
 * which is how «no hay productos con poco stock» came to be said when the question had failed (V-22).
 *
 * ## What the question is
 *
 * Whatever `source` reads: the filters, the page, the record. Nothing else declares it, so it cannot
 * be forgotten; `about` is for what it depends on and does not send. Asking the same again keeps the
 * answer on screen, also when it fails: the window's notice says so. When a signal it reads has moved,
 * what there is answers something else: the screen waits, and a failure leaves it without rows
 * instead of with somebody else's.
 */
export function refreshable<T>(source: () => Observable<T>, options: ReadOptions<T> = {}): Refreshable<T> {
  const injector = inject(Injector);
  const answer = signal<{ value: T } | null>(null);
  const outcome = signal<'idle' | 'asking' | 'answered' | 'failed'>('idle');
  /** What is on its way, or was not answered, is not what the answer on screen was for. */
  const another = signal(false);
  const refused = signal<unknown>(null);
  let question: Question<T> | undefined;
  let answered: Question<T> | undefined;
  let asking: Subscription | undefined;
  let next: Subscription | undefined;
  let times = 0;
  const drop = () => {
    asking?.unsubscribe();
    next?.unsubscribe();
  };
  inject(DestroyRef).onDestroy(drop);

  const lookAgain = () => {
    const held = untracked(answer);
    const wait = held && untracked(() => options.again?.(held.value, times));
    if (typeof wait !== 'number') return;
    next?.unsubscribe();
    next = timer(wait).subscribe(() => {
      if (document.hidden) return lookAgain();
      times += 1;
      request();
    });
  };

  const ask = (): Question<T> => {
    // Read again only if a signal it depends on moved, and then it is another question already asked.
    const now = question && untracked(question.asked);
    if (question && now && now !== question.as) return { asked: question.asked, as: now };
    const asked = computed(() => {
      options.about?.();
      return source();
    });
    const as = untracked(asked);
    // The same one. The observable is new because what the source reads may not all be signals.
    const again: Question<T> = { asked, as };
    if (answered === question && untracked(answer)) answered = again;
    return again;
  };

  const request = () => {
    drop();
    const mine = ask();
    question = mine;
    another.set(answered !== mine);
    outcome.set('asking');
    // Whoever asks from an effect is following the question, not what a request looks at to be sent.
    asking = untracked(() =>
      mine.as.subscribe({
        next: (value) => {
          answered = mine;
          answer.set({ value });
          another.set(false);
          outcome.set('answered');
          options.answered?.(value);
          // Unless what the screen did with it was asking for something else.
          if (question === mine) lookAgain();
        },
        error: (error: unknown) => {
          const nothing = answered !== mine;
          if (nothing) {
            answered = undefined;
            answer.set(null);
          }
          refused.set(error);
          outcome.set('failed');
          if (nothing) options.refused?.(error);
          lookAgain();
        },
      }),
    );
  };

  const load = () => {
    times = 0;
    request();
  };

  const loadSoon = () => {
    drop();
    outcome.set('asking');
    asking = timer(PAUSE_MS).subscribe(load);
  };

  const set = (value: T) => {
    drop();
    times = 0;
    question = ask();
    answered = question;
    answer.set({ value });
    another.set(false);
    outcome.set('answered');
    lookAgain();
  };

  const state = computed<ReadState>(() => {
    if (answer() && !(another() && outcome() === 'asking')) return 'ready';
    return outcome() === 'failed' ? 'failed' : 'loading';
  });

  return {
    value: computed(() => (state() === 'ready' ? answer()?.value : undefined)),
    latest: computed(() => answer()?.value),
    state,
    loading: computed(() => state() === 'loading' && outcome() === 'asking'),
    refreshing: computed(() => outcome() === 'asking'),
    // Asked for late, and only when it is drawn: the words follow the language of the screen.
    error: computed(() =>
      state() === 'failed' ? injector.get(NotificationService).httpErrorMessage(refused(), options.failed ?? 'common.load_failed') : null,
    ),
    reason: computed(() => (state() === 'failed' ? refused() : null)),
    load,
    loadSoon,
    // Not tracked: a panel asks from an effect, and must not ask again because the answer came.
    ensure: () => {
      if (untracked(outcome) === 'idle') load();
    },
    reload: () => {
      if (untracked(outcome) !== 'idle') load();
    },
    set,
    update: (change) => {
      const held = untracked(answer);
      if (held && !untracked(another)) answer.set({ value: change(held.value) });
      if (untracked(outcome) === 'asking') load();
      else lookAgain();
    },
    clear: () => {
      drop();
      question = answered = undefined;
      answer.set(null);
      another.set(false);
      outcome.set('idle');
    },
  };
}
