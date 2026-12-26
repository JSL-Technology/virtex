import { BreakpointObserver } from '@angular/cdk/layout';
import { Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';

/** Below this width the shell is a phone's. The same line the styles draw with `ds.bp-down('md')`. */
export const COMPACT = '(max-width: 767.98px)';

/** What the size of the window decides beyond how things look: what is offered, and where. */
@Injectable({ providedIn: 'root' })
export class ViewportService {
  /** The menu is a drawer, the search takes the whole bar, and what does not fit is in the account menu. */
  readonly compact = toSignal(inject(BreakpointObserver).observe(COMPACT).pipe(map((state) => state.matches)), { requireSync: true });
}
