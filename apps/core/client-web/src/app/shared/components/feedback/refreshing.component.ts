import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';

import type { ScreenRead } from '../../../core/http/reads/refreshable';

/**
 * What is on screen is being asked for again, and it stays there meanwhile.
 *
 * A list that was refreshed went back to its skeleton and lost the place of whoever was reading it.
 * It is a line above the content, takes no room, and only appears if the answer takes a while: one
 * that flashes on every refresh is noise. Not a live region, for the same reason.
 */
@Component({
  selector: 'vx-refreshing',
  imports: [TranslateModule],
  template: `
    @if (read()?.refreshing() && !read()?.loading()) {
      <span class="vx-refreshing__line" role="progressbar" [attr.aria-label]="'common.refreshing' | translate"></span>
    }
  `,
  styleUrl: './refreshing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VxRefreshingComponent {
  readonly read = input<ScreenRead | null>(null);
}
