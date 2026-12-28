import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, Lock, RotateCcw, TriangleAlert } from 'lucide-angular';
import { injectMissingReads } from '../../../core/http/reads/window-surface';

/**
 * It failed, and here is how to try again.
 *
 * ## Why this is a component and not a toast
 *
 * A toast fades. A panel that failed to load is still failed thirty seconds later, and the reader
 * who looked away has no way to find out what the message said. Anything that leaves a region of
 * the screen empty has to say so IN that region, and offer the retry there.
 *
 * The audit found the opposite everywhere: a failed request set a `loading` flag back to false and
 * the panel simply rendered as if the answer had been "nothing". "No data" and "we could not ask"
 * are different facts and a reader cannot tell them apart.
 *
 * ## «You may not» is not «it failed»
 *
 * When everything the window is missing was refused for lack of access, it says that, says whom to
 * ask, and offers no retry: asking again gives the same answer (auditoría V-22). The reason comes
 * from the window's own reads, so the screen does not have to classify its error.
 */
@Component({
  selector: 'vx-error-state',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule],
  template: `
    <lucide-icon [img]="denied() ? LockIcon : AlertIcon" class="empty-icon" aria-hidden="true"></lucide-icon>
    <p class="empty-title">{{ (denied() ? 'window_reads.denied_title' : titleKey()) | translate }}</p>
    @if (denied()) {
      <p class="empty-description">
        @if (reads.names(); as list) { {{ 'window_reads.missing' | translate: { list } }} }
        {{ 'window_reads.denied_help' | translate }}
      </p>
    } @else if (detail(); as message) {
      <p class="empty-description">{{ message }}</p>
    }
    @if (retryable() && !denied()) {
      <button type="button" class="vx-error-state__retry" (click)="retry.emit()">
        <lucide-icon [img]="RetryIcon" aria-hidden="true"></lucide-icon>
        {{ 'common.retry' | translate }}
      </button>
    }
  `,
  styleUrls: ['./error-state.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'alert', '[class.vx-error-state--denied]': 'denied()' },
})
export class VxErrorStateComponent {
  /** What failed: a catalogue key, or a sentence the API already localised — the pipe leaves it as it is. */
  readonly titleKey = input('common.load_failed');
  /**
   * The server's own words, already translated.
   *
   * A message, not a key: what comes back from the API has been localised by the API, and a
   * client that looks it up in its own catalogue would print the key for anything the server
   * knows about and the client does not.
   */
  readonly detail = input<string | null>(null);
  readonly retryable = input(true);
  readonly retry = output<void>();

  protected readonly reads = injectMissingReads();
  protected readonly denied = computed(() => this.reads.denied());

  protected readonly AlertIcon = TriangleAlert;
  protected readonly LockIcon = Lock;
  protected readonly RetryIcon = RotateCcw;

  constructor() {
    this.reads.explainWhileDrawn(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
  }
}
