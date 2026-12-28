import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectMissingReads } from '../../../core/http/reads/window-surface';
import { VxErrorStateComponent } from './error-state.component';

/**
 * «No podemos decir si hay algo aquí»: what replaces an empty state while the window is missing a
 * read. Nothing came, and it is not known whether that is because there is nothing (V-22).
 */
@Component({
  selector: 'vx-unknown-state',
  standalone: true,
  imports: [VxErrorStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ':host { display: block; }',
  template: `
    <vx-error-state titleKey="window_reads.unknown_title" [detail]="detail()" (retry)="reads.reload()" />
  `,
})
export class VxUnknownStateComponent {
  protected readonly reads = injectMissingReads();
  private readonly translate = inject(TranslateService);

  protected detail(): string | null {
    const list = this.reads.names();
    return list ? (this.translate.instant('window_reads.missing', { list }) as string) : null;
  }
}
