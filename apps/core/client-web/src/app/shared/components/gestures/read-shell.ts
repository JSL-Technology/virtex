import { Directive, computed, input, output } from '@angular/core';

import type { ScreenRead } from '../../../core/http/reads/refreshable';

/**
 * What the shells of a screen that reads have in common: waiting, having failed, asking again.
 *
 * A page hands over its read and keeps none of the three. `loading`, `error` and `(reload)` are for
 * what a page adds to it: the other reads of a screen with several.
 */
@Directive()
export abstract class ReadShell {
  /** The read this screen draws. */
  readonly read = input<ScreenRead | null>(null);

  readonly loading = input(false);
  /**
   * What went wrong, or `null`: an i18n key or a sentence the server already wrote, since the
   * translation pipe leaves alone what it does not know. Two inputs for the same thing would make
   * each page choose, and half would choose wrong.
   *
   * Also `true`, from a page that only knows that it failed: it is said with the common message.
   * Four lists passed it, and the title of the error read «true».
   */
  readonly error = input<string | null, string | boolean | null>(null, {
    transform: (value) => (value === true ? 'common.load_failed' : value || null),
  });

  /** The person asked to read again, or the data moved while the screen was out of sight. */
  readonly reload = output<void>();

  protected readonly waiting = computed(() => this.loading() || !!this.read()?.loading());
  protected readonly failure = computed(() => this.error() ?? this.read()?.error() ?? null);

  protected again(): void {
    this.read()?.load();
    this.reload.emit();
  }
}
