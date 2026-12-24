import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectMissingReads } from './window-surface';

/**
 * «No hay pagos», said only when it is known.
 *
 *     <p>{{ 'inventory.lots.no_history' | vxNone }}</p>
 *
 * Exactly `translate` for a sentence that claims there is nothing — except while the window is
 * missing something it asked for, when an empty panel proves nothing and it says that it could not
 * be read (auditoría V-22). A list says it through `vx-list-shell` and a panel through
 * `vx-empty-state`; this is for the one-line sentences inside a card or a table.
 * `no-false-empties.spec.ts` keeps the three as the only ways of claiming it.
 *
 * Impure for the reason `translate` is: its answer changes with the language and with the window.
 */
@Pipe({ name: 'vxNone', standalone: true, pure: false })
export class NonePipe implements PipeTransform {
  private readonly reads = injectMissingReads();
  private readonly translate = inject(TranslateService);

  transform(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(this.reads.some() ? 'window_reads.unknown_short' : key, params);
  }
}
