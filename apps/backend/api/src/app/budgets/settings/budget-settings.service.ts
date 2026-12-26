import { Injectable } from '@nestjs/common';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { enumField, intField } from '../../contracts/settings/settings-field-rules';
import { BUDGET_CONTROL_MODES } from '../../contracts/accounting/budget-control.contract';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { BudgetSettings } from './budget-settings.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** What a posting past its budget line does (FINB-20), owned by budgets (ARQ-03, ADR-0040). */
@Injectable()
export class BudgetSettingsService extends DomainSettingsProvider<BudgetSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'budgets',
      entity: BudgetSettings,
      fields: { budgetControlMode: enumField(BUDGET_CONTROL_MODES), budgetToleranceBps: intField(0, 5000) },
    });
  }
}
