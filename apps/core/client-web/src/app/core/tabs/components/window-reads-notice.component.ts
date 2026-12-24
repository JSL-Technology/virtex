import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideAngularModule, CloudOff, Lock, RotateCw } from 'lucide-angular';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { injectMissingReads } from '../../http/reads/window-surface';

/**
 * «Una parte de esta pantalla no se pudo cargar», above the screen it is about (V-22).
 *
 * It says which part when the part has a name, that what is missing may look empty without being
 * so, and what to do: load the screen again, or — when the reason is the person's access — whom to
 * ask, because loading it again would refuse again. It keeps quiet while a list or an empty state
 * inside the window is already explaining the same thing.
 */
@Component({
  selector: 'app-window-reads-notice',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (reads.some() && !reads.explained()) {
      <div class="reads-notice" [class.reads-notice--denied]="reads.denied()" role="status">
        <lucide-icon [img]="reads.denied() ? LockIcon : FailedIcon" [size]="18" aria-hidden="true"></lucide-icon>
        <div class="reads-notice__text">
          <p class="reads-notice__title">
            {{ (reads.denied() ? 'window_reads.denied_part_title' : 'window_reads.failed_title') | translate }}
          </p>
          <p>
            @if (reads.names(); as list) { {{ 'window_reads.missing' | translate: { list } }} }
            {{ (reads.denied() ? 'window_reads.denied_help' : 'window_reads.failed_help') | translate }}
          </p>
        </div>
        @if (!reads.denied()) {
          <button type="button" class="reads-notice__retry" (click)="reads.reload()">
            <lucide-icon [img]="ReloadIcon" [size]="15" aria-hidden="true"></lucide-icon>
            {{ 'window_reads.reload' | translate }}
          </button>
        }
      </div>
    }
  `,
  styles: [`
    .reads-notice {
      display: flex; align-items: flex-start; gap: 12px; margin: 12px 24px 0; padding: 12px 16px;
      border: 1px solid var(--warning-border, var(--border-color)); border-radius: 8px;
      background: var(--warning-surface); color: var(--warning-text);
    }
    .reads-notice--denied { background: var(--bg-secondary); color: var(--text-primary); border-color: var(--border-color); }
    .reads-notice__text { flex: 1; min-width: 0; }
    .reads-notice__text p { margin: 0; font-size: 0.875rem; }
    .reads-notice__text .reads-notice__title { font-weight: 600; margin-bottom: 2px; }
    .reads-notice__retry {
      display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; padding: 6px 12px; cursor: pointer;
      border: 1px solid var(--border-color); border-radius: 6px; background: var(--bg-primary); color: var(--text-primary);
    }
    @media (max-width: 560px) {
      .reads-notice { flex-wrap: wrap; margin-inline: 12px; }
      .reads-notice__retry { width: 100%; justify-content: center; }
    }
  `],
})
export class WindowReadsNoticeComponent {
  protected readonly reads = injectMissingReads();
  protected readonly FailedIcon = CloudOff;
  protected readonly LockIcon = Lock;
  protected readonly ReloadIcon = RotateCw;
}
