import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { Subscription } from 'rxjs';
import type { StoredPreference } from '@virtex/shared/types';
import { UserPreferencesService } from '../../../core/preferences/user-preferences.service';
import { NotificationService } from '../../../core/services/notification';
import { boardPayload, readBoard, sameBoard, type Board } from './board-layout';
import { DEFAULT_BOARD, type PlacedIndicator } from './indicator-catalogue';

const KEY = 'reports.indicators' as const;
/** The shape of what is saved. A later one is not understood here, and the default is shown. */
const SCHEMA_VERSION = 1;
/** Long enough for a drag that pushes five cards to be one save. */
export const SAVE_DELAY_MS = 600;
/** Where the board lived, in the browser and for whoever used it. Nobody reads it any more. */
const OLD_BROWSER_KEY = 'dashboard_layout';

type Payload = ReturnType<typeof boardPayload>;

/**
 * The board of whoever is looking, kept in their account for this company. Provided by the page.
 *
 * It was in the browser: the board arranged at the office was not there at home, and two people on
 * one computer shared it (auditoría V-17). Changes save themselves. One request at a time, over the
 * revision last seen: if the board was changed in another window, that one is shown and said,
 * instead of one of the two disappearing in silence.
 */
@Injectable()
export class BoardService {
  private readonly preferences = inject(UserPreferencesService);
  private readonly notifications = inject(NotificationService);

  private readonly cards = signal<PlacedIndicator[]>([...DEFAULT_BOARD]);
  private readonly reading = signal<'loading' | 'ready' | 'failed'>('loading');
  private readonly saveState = signal<'saved' | 'saving' | 'failed'>('saved');

  readonly board = this.cards.asReadonly();
  readonly loading = computed(() => this.reading() === 'loading');
  /** Not while it is unknown what the person had: what they arranged now would be over nothing. */
  readonly editable = computed(() => this.reading() === 'ready');
  readonly saving = this.saveState.asReadonly();
  readonly isDefault = computed(() => sameBoard(this.cards(), DEFAULT_BOARD));

  /**
   * How many times the whole board gave way to another. The grid library places a card that arrives
   * against the ones that have not moved yet, and puts it elsewhere: another board is another grid.
   */
  readonly replaced = signal(0);

  private revision = 0;
  /** What the server does not know yet: the board as it is, or that there is none of the person's own. */
  private pending: 'save' | 'forget' | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: Subscription | undefined;
  private busy = false;

  constructor() {
    try {
      globalThis.localStorage?.removeItem(OLD_BROWSER_KEY);
    } catch {
      // A browser that keeps nothing has nothing to clean.
    }
    inject(DestroyRef).onDestroy(() => {
      this.asking?.unsubscribe();
      // What was changed in the last instant is still sent: the request outlives the screen.
      this.flush();
    });
  }

  /** Reads the saved board, unless there are changes of this window still to be sent. */
  load(): void {
    if (this.busy || this.pending) return;
    this.asking?.unsubscribe();
    this.asking = this.preferences.read<Payload>(KEY).subscribe({
      next: (stored) => {
        this.adopt(stored);
        this.reading.set('ready');
      },
      // The window's own notice says it could not be read; the usual board is still a board.
      error: () => {
        if (this.reading() === 'loading') this.reading.set('failed');
      },
    });
  }

  change(next: Board): void {
    if (sameBoard(next, this.cards())) return;
    this.cards.set([...next]);
    this.schedule('save');
  }

  /** Another board in place of this one, such as the one «Volver al original» took away. */
  replace(next: Board): void {
    this.show(next);
    this.schedule('save');
  }

  restore(): void {
    this.show(DEFAULT_BOARD);
    this.schedule('forget');
  }

  /** Sends now what was waiting: on finishing, on leaving. */
  flush(): void {
    clearTimeout(this.timer);
    if (this.busy || !this.pending) return;
    const what = this.pending;
    this.pending = null;
    this.busy = true;
    this.saveState.set('saving');
    if (what === 'forget') {
      this.preferences.forget(KEY).subscribe({ next: () => this.saved(0), error: (error) => this.failed(what, error) });
      return;
    }
    this.preferences
      .save<Payload>(KEY, { schemaVersion: SCHEMA_VERSION, baseRevision: this.revision, payload: boardPayload(this.cards()) })
      .subscribe({
        next: (result) => {
          if ('conflict' in result) {
            this.pending = null;
            this.adopt(result.current);
            this.notifications.showInfo('indicators.board.changed_elsewhere');
            this.saved(result.current.revision);
          } else {
            this.saved(result.revision);
          }
        },
        error: (error) => this.failed(what, error),
      });
  }

  private schedule(what: 'save' | 'forget'): void {
    this.asking?.unsubscribe();
    this.pending = what;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  private saved(revision: number): void {
    this.revision = revision;
    this.busy = false;
    this.saveState.set('saved');
    this.flush();
  }

  /** It stays waiting: the next change, or finishing, tries again. */
  private failed(what: 'save' | 'forget', error: unknown): void {
    this.busy = false;
    this.pending ??= what;
    this.saveState.set('failed');
    this.notifications.showHttpError(error, 'indicators.board.not_saved');
  }

  private adopt(stored: StoredPreference<Payload> | null): void {
    this.revision = stored?.revision ?? 0;
    const board = stored && stored.schemaVersion <= SCHEMA_VERSION ? readBoard(stored.payload) : null;
    this.show(board ?? DEFAULT_BOARD);
  }

  private show(next: Board): void {
    if (sameBoard(next, this.cards())) return;
    this.cards.set([...next]);
    this.replaced.update((times) => times + 1);
  }
}
