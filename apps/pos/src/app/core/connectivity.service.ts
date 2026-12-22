import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { MonoTypeOperatorFunction, tap } from 'rxjs';
import { isUnreachable } from '../domain/offline-sale';

/**
 * Whether the till is on its own.
 *
 * A network with no server behind it (its host is down, the shop's line is up) is an outage like
 * any other, so two things are watched: what the device says of its network, and whether the last
 * thing asked of the server got an answer. A refusal is an answer.
 */
@Injectable({ providedIn: 'root' })
export class ConnectivityService {
  /** The device has a network. */
  readonly online = signal(
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  /** The last thing asked of the server got no answer. */
  private readonly _unanswered = signal(false);
  readonly unanswered = this._unanswered.asReadonly();
  /** No network, or no server behind it. */
  readonly offline = computed(() => !this.online() || this._unanswered());

  constructor() {
    if (typeof window === 'undefined') return;
    const up = () => this.online.set(true);
    const down = () => this.online.set(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    });
  }

  /** Learn from a request whether the server answers. */
  watch<T>(): MonoTypeOperatorFunction<T> {
    return tap({
      next: () => this._unanswered.set(false),
      error: (error: unknown) => this._unanswered.set(isUnreachable(error)),
    });
  }
}
