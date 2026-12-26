import { Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import type { BudgetControlMode } from '../../contracts/accounting/budget-control.contract';

/** What the budget control does with a posting past its line (FINB-20; ARQ-03, ADR-0040). */
@Check('CHK_budget_settings_control_mode', `"budget_control_mode" IN ('block', 'warn', 'none')`)
@Check('CHK_budget_settings_tolerance', '"budget_tolerance_bps" BETWEEN 0 AND 5000')
@Entity({ name: 'budget_settings' })
export class BudgetSettings extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_budget_settings_organization' })
  organization?: unknown;

  /** `block` refuses it, `warn` lets it through and tells whoever looks after budgets, `none` only measures it. */
  @Column({ name: 'budget_control_mode', type: 'varchar', length: 5, default: 'block' })
  budgetControlMode!: BudgetControlMode;

  /** How far past its line a posting may go before the control acts, in basis points. 0: not at all. */
  @Column({ name: 'budget_tolerance_bps', type: 'int', default: 0 })
  budgetToleranceBps!: number;
}
