import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideAngularModule, ExternalLink, ScanBarcode, Banknote, ClipboardCheck, Printer } from 'lucide-angular';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { POS_URL } from '../../../core/tokens/pos-url';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { NoticeShellComponent } from '../../../shared/components/gestures';

/**
 * The point of sale's place in the ERP: a door to the till, not the till.
 *
 * Selling used to happen in a screen embedded here, and in a separate application at the same
 * time — two tills with different features, rules and bugs. The till is now one application,
 * `apps/pos`, deployed apart from the ERP. This window stays at `sales/pos` so the menu entry,
 * bookmarks and restored tabs keep working; it says where selling went and opens it — with the same
 * session, since both applications share the origin.
 */
@Component({
  selector: 'app-pos-launcher-page',
  standalone: true,
  imports: [CanOpenDirective, LucideAngularModule, NoticeShellComponent, TranslateModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <vx-notice-shell [icon]="ScanIcon" titleKey="page_titles.point_of_sale">
      <p>{{ 'sales.pos_launcher.lead' | translate }}</p>
      <ul class="launcher__features">
        <li><lucide-icon [img]="ScanIcon" size="18" aria-hidden="true"></lucide-icon>{{ 'sales.pos_launcher.feature_scan' | translate }}</li>
        <li><lucide-icon [img]="CashIcon" size="18" aria-hidden="true"></lucide-icon>{{ 'sales.pos_launcher.feature_payments' | translate }}</li>
        <li><lucide-icon [img]="ShiftIcon" size="18" aria-hidden="true"></lucide-icon>{{ 'sales.pos_launcher.feature_shift' | translate }}</li>
        <li><lucide-icon [img]="PrintIcon" size="18" aria-hidden="true"></lucide-icon>{{ 'sales.pos_launcher.feature_receipts' | translate }}</li>
      </ul>
      <p class="section-note">{{ 'sales.pos_launcher.same_session' | translate }}</p>

      <ng-container noticeActions>
        <a class="primary-button" [href]="posUrl" target="_blank" rel="noopener" data-testid="open-pos">
          <lucide-icon [img]="OpenIcon" size="16" aria-hidden="true"></lucide-icon>
          <span>{{ 'sales.pos_launcher.open' | translate }}</span>
        </a>
        <a class="secondary-button" appCanOpen routerLink="/sales/history">{{ 'page_titles.pos_tickets' | translate }}</a>
      </ng-container>
    </vx-notice-shell>
  `,
  styles: [
    `
      .launcher__features { display: grid; gap: var(--space-2); margin: 0 auto; padding: 0; list-style: none; text-align: left; color: var(--content-primary); }
      .launcher__features li { display: flex; align-items: center; gap: var(--space-2); }
      .launcher__features lucide-icon { color: var(--accent-text); }
    `,
  ],
})
export class PosLauncherPage {
  protected readonly posUrl = POS_URL;
  protected readonly OpenIcon = ExternalLink;
  protected readonly ScanIcon = ScanBarcode;
  protected readonly CashIcon = Banknote;
  protected readonly ShiftIcon = ClipboardCheck;
  protected readonly PrintIcon = Printer;
}
