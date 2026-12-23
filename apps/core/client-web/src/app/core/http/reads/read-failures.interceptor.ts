import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs/operators';
import { failureKindOf, isScreenRead, resourceOf } from './read-failure';
import { WindowReadsService } from './window-reads.service';

/**
 * Notes, against the window that asked, every read that did not come back (V-22).
 *
 * Outermost of the chain: what it sees is the final outcome, after the session was renewed and a
 * passing failure was retried. It never changes the outcome — the screen still gets the error.
 */
export const readFailuresInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isScreenRead(request)) return next(request);

  const reads = inject(WindowReadsService);
  const surface = reads.current();
  if (!surface) return next(request);

  const resource = resourceOf(request.url);
  return next(request).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) reads.answered(surface, resource);
      },
      error: (error: unknown) => {
        const kind = failureKindOf(error);
        if (kind) reads.failed(surface, { resource, kind, status: (error as { status: number }).status });
      },
    }),
  );
};
