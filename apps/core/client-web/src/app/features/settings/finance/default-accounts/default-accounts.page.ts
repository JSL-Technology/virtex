import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { SettingsSectionComponent } from '../../shared/settings-section.component';
import { SettingsSaveBarComponent } from '../../shell';
import { SECTION_DECLARATIONS } from '../settings-declarations';
import { CombinedSettingsPage } from '../combined-sections';
import { CanOpenDirective } from '../../../../core/modules/can-open.directive';

/**
 * Every default account in one place: sales, purchases, cash, assets, currency, taxes, closing,
 * intercompany and inventory — the accounts a posting uses when its document names none.
 *
 * They were spread over six sections (one of them with a single account), so reviewing the chart's
 * defaults meant six sections and six saves.
 */
@Component({
  selector: 'app-default-accounts-page',
  standalone: true,
  imports: [CanOpenDirective, TranslateModule, RouterLink, SettingsSectionComponent, SettingsSaveBarComponent],
  template: `
    <div class="s-page combined">
      @for (block of declarations; track block.section) {
        @if (block.groups.length) {
          <app-settings-section [section]="block.section" [groups]="block.groups" [policies]="[]" [embedded]="true"
            [titleKey]="block.titleKey" [anchor]="block.anchor === focus() ? block.anchor : null" />
        }
      }
      <p class="section-note">
        {{ 'settings.sections.default_accounts_links' | translate }}
        <a routerLink="/accounting/chart-of-accounts" [appCanOpen]="'/accounting/chart-of-accounts'">{{ 'settings.sections.go_chart_of_accounts' | translate }}</a>
      </p>
      @if (canEdit()) {
        <vx-settings-save-bar [dirty]="dirty()" [saving]="saving()" (save)="save()" (discard)="discard()" />
      }
    </div>
  `,
  //  Several cards under each block: the blocks stand further apart than the cards do.
  styles: [`.combined { gap: var(--space-8); }`],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DefaultAccountsPage extends CombinedSettingsPage {
  protected readonly declarations = SECTION_DECLARATIONS;
}
