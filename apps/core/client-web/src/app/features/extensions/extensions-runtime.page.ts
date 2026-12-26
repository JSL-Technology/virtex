import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, RefreshCw } from 'lucide-angular';
import { ExtensionsService, RuntimeExtension } from './extensions.service';
import { ExtensionHostComponent } from './extension-host.component';
import { VxEmptyStateComponent } from '../../shared/components/feedback';
import { PageShellComponent } from '../../shared/components/gestures';

/**
 * Where installed UI extensions actually run in the app. It asks the API which extensions this
 * tenant has enabled with a UI, then mounts each one in its own sandboxed {@link ExtensionHostComponent}.
 * This is the client-side runtime — the counterpart to the server-side isolate.
 */
@Component({
  selector: 'app-extensions-runtime-page',
  standalone: true,
  imports: [PageShellComponent, VxEmptyStateComponent, CommonModule, RouterLink, TranslateModule, LucideAngularModule, ExtensionHostComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <vx-page-shell titleKey="page_titles.extensions_runtime" [loading]="loading()">
      <button pageActions type="button" class="secondary-button" (click)="refresh()" [disabled]="loading()">
        <lucide-icon [img]="RefreshIcon" [size]="16" aria-hidden="true"></lucide-icon>
        <span>{{ 'common.refresh' | translate }}</span>
      </button>

      @if (extensions().length === 0) {
        <vx-empty-state titleKey="extensions.none_enabled">
          <a action class="secondary-button" [routerLink]="[]" queryParamsHandling="preserve" fragment="settings/extensions">{{ 'extensions.go_to_manager' | translate }}</a>
        </vx-empty-state>
      } @else {
        <div class="run__grid">
          @for (ext of extensions(); track ext.name) {
            <section class="card">
              <header class="card__head">
                <h2 class="card__title">{{ ext.name }}</h2>
                <p class="card__subtitle">{{ 'extensions.version' | translate: { version: ext.version } }}</p>
              </header>
              <div class="card__body">
                <app-extension-host [extension]="ext" [context]="baseContext" />
              </div>
            </section>
          }
        </div>
      }
    </vx-page-shell>
  `,
  styles: [
    `
      .run__grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(360px, 100%), 1fr));
        gap: var(--space-4);
      }
    `,
  ],
})
export class ExtensionsRuntimePage {
  private readonly service = inject(ExtensionsService);

  protected readonly RefreshIcon = RefreshCw;

  readonly extensions = signal<RuntimeExtension[]>([]);
  readonly loading = signal(true);

  /** Context handed to every extension. The API proxy authenticates via the session, not this. */
  readonly baseContext: Record<string, unknown> = { host: 'virtex-web' };

  constructor() {
    this.refresh();
  }

  refresh(): void {
    this.loading.set(true);
    this.service.runtime().subscribe({
      next: (list) => {
        this.extensions.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.extensions.set([]);
        this.loading.set(false);
      },
    });
  }
}
