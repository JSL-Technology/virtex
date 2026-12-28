import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { SettingsSectionComponent } from '../../shared/settings-section.component';
import { SettingsSaveBarComponent } from '../../shell';
import { SECTION_DECLARATIONS } from '../settings-declarations';
import { CombinedSettingsPage } from '../combined-sections';
import { CanOpenDirective } from '../../../../core/modules/can-open.directive';

/**
 * The company's accounting and tax rules: the books' currency and how exchange rates are taken,
 * the default payment term, the taxpayer type, and how long fiscal documents are kept.
 *
 * Each lived beside a handful of accounts in a section of its own («Cierre fiscal» held one account
 * and one number). Rules are read and changed differently from accounts, so they have their page.
 */
@Component({
  selector: 'app-accounting-policies-page',
  standalone: true,
  imports: [CanOpenDirective, TranslateModule, RouterLink, SettingsSectionComponent, SettingsSaveBarComponent],
  template: `
    <div class="s-page combined">
      @for (block of declarations; track block.section) {
        @if (block.policies.length || block.section === 'currencies') {
          <app-settings-section [section]="block.section" [groups]="[]" [policies]="block.policies" [embedded]="true"
            [showBaseCurrency]="block.section === 'currencies'" [titleKey]="block.titleKey"
            [anchor]="block.anchor === focus() ? block.anchor : null" />
        }
      }
      <p class="section-note">
        {{ 'settings.sections.policies_links' | translate }}
        <a routerLink="/masters/currencies" [appCanOpen]="'/masters/currencies'">{{ 'settings.sections.go_currencies' | translate }}</a> ·
        <a routerLink="/masters/taxes" [appCanOpen]="'/masters/taxes'">{{ 'settings.sections.go_tax_rates' | translate }}</a> ·
        <a routerLink="/accounting/periods" [appCanOpen]="'/accounting/periods'">{{ 'settings.sections.go_periods' | translate }}</a>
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
export class AccountingPoliciesPage extends CombinedSettingsPage {
  protected readonly declarations = SECTION_DECLARATIONS;
}
