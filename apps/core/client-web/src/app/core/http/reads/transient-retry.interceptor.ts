import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { throwError, timer } from 'rxjs';
import { retry } from 'rxjs/operators';

/** Two more attempts: after about 0.3 s and 0.9 s. */
export const RETRIES = 2;
const BASE_DELAY_MS = 300;

/** The server was not reached, or was between two instances. Nothing about the request is wrong. */
const PASSING = new Set([0, 502, 503, 504]);

/**
 * Repeats a READ that failed for a passing reason, before telling anybody.
 *
 * A deployment, a proxy restarting or a phone changing networks fails a request that would work a
 * second later, and until now each of those reached the screen as a missing list. Only GET and
 * HEAD: they change nothing, so asking twice is asking once. A write is never repeated here — its
 * key and its rules live in `idempotencyInterceptor`.
 *
 * With no connection at all it fails at once: waiting would only delay saying so. It also does not
 * insist when the server names its own wait (`Retry-After`). The delay grows and carries jitter so
 * that a whole office does not return in the same instant.
 */
export const transientRetryInterceptor: HttpInterceptorFn = (request, next) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return next(request);
  const navigator = inject(DOCUMENT).defaultView?.navigator;

  return next(request).pipe(
    retry({
      count: RETRIES,
      delay: (error: unknown, attempt) => {
        const passing =
          error instanceof HttpErrorResponse &&
          PASSING.has(error.status) &&
          !error.headers.has('Retry-After') &&
          navigator?.onLine !== false;
        return passing ? timer(BASE_DELAY_MS * 3 ** (attempt - 1) * (0.75 + Math.random() / 2)) : throwError(() => error);
      },
    }),
  );
};
