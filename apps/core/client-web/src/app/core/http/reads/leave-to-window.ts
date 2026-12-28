import { EMPTY, MonoTypeOperatorFunction } from 'rxjs';
import { catchError } from 'rxjs/operators';

/**
 * For a read the screen can do without: if it fails, the window says so and the screen goes on.
 *
 * The interceptor has already noted the failure against the window, which shows what is missing and
 * how to load it again (V-22). Without this, the error went on to nobody: a `subscribe` with only a
 * `next` reports it as an uncaught exception, and a `toSignal` keeps it and throws it every time the
 * template reads the signal — which is how a product could not be edited because a secondary read of
 * the invoicing settings had failed.
 *
 * Not for what the screen is about: that has its own state, with its own message.
 */
export function leaveToWindow<T>(): MonoTypeOperatorFunction<T> {
  return catchError(() => EMPTY);
}
