import { Entity, Column, Index } from 'typeorm';
import { ConceptCalculation, ConceptType } from '@virtex/shared/types';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformer } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * A configurable line a payroll run can produce — an earning, a deduction, or an employer cost.
 *
 * ## Why concepts are rows, not code
 *
 * "Add a transport allowance", "start deducting a cooperative saving", "this bonus is taxable but
 * that one is not" are configuration, not deployments. Each concept declares its type, how it is
 * computed, whether it is taxable for ISR, whether it forms part of the TSS contributory base, and
 * the ledger account it posts to. The calculation engine consumes them; adding one never touches
 * the engine. Statutory concepts (AFP/SFS/ISR) are seeded as system rows so the payslip can carry
 * them as named lines while their amounts come from the versioned parameters.
 */
@Entity('payroll_concepts')
@Index('IDX_payroll_concept_org_code', ['organizationId', 'code'], { unique: true })
export class PayrollConcept extends BaseEntity {
  /** Stable code the run input and reports refer to (e.g. `BASE`, `OT`, `AFP`, `ISR`, `LOAN`). */
  @Column()
  code: string;

  @Column()
  name: string;

  @Column({ name: 'type', type: 'enum', enum: ConceptType })
  type: ConceptType;

  @Column({
    name: 'calculation',
    type: 'enum',
    enum: ConceptCalculation,
    default: ConceptCalculation.FIXED,
  })
  calculation: ConceptCalculation;

  /** PERCENTAGE: the rate (0.03 = 3 %). HOURLY: the premium multiplier (1.35, 2.0, 1.15). Null otherwise. */
  @Column({
    name: 'rate',
    type: 'numeric',
    precision: 9,
    scale: 6,
    nullable: true,
    transformer: numericTransformer,
  })
  rate: number | null;

  /** Whether this earning is part of the ISR taxable base. Regalía, for instance, is not. */
  @Column({ name: 'taxable', type: 'boolean', default: true })
  taxable: boolean;

  /** Whether this earning forms part of the TSS contributory (SFS/AFP) base. */
  @Column({ name: 'contributes_to_social_security', type: 'boolean', default: true })
  contributesToSocialSecurity: boolean;

  /** The account this concept posts to. Falls back to the settings default for its kind when null. */
  @Column({ name: 'account_id', type: 'uuid', nullable: true })
  accountId: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 100 })
  sortOrder: number;

  @Column({ name: 'active', type: 'boolean', default: true })
  active: boolean;

  /** Seeded concept that the product relies on (AFP/SFS/ISR/BASE). Cannot be deleted by a tenant. */
  @Column({ name: 'is_system', type: 'boolean', default: false })
  isSystem: boolean;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_payroll_concepts_organization')
  organization?: TenantRef;
}
