import { NotAudited } from '../../audit/audited.decorator';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformer } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * A variable input for one employee on one run — the "novedades de nómina" of the period.
 *
 * ## Why this exists
 *
 * Base salary is versioned on {@link EmployeeCompensation} and read automatically, but a payroll is
 * more than the base: the overtime hours worked this month, a one-off bonus, this month's loan
 * instalment. Those are facts about the *period*, not standing configuration, so they are captured
 * per run against a {@link PayrollConcept} by its code. The calculation reads them, resolves each
 * against its concept (which decides taxable/TSS treatment and how the amount is formed), and never
 * trusts a client-computed total — the input carries hours or a principal, the engine does the money.
 *
 * A row is unique per (run, employee, concept): one overtime figure, one loan instalment, per period.
 * Editable only while the run is DRAFT/CALCULATED; an approved run is immutable, so its inputs are too.
 */
@NotAudited('an input of the payroll run, which is audited')
@Entity('payroll_inputs')
@Check('CHK_payroll_inputs_not_negative', 'COALESCE("amount", 0) >= 0 AND COALESCE("quantity", 0) >= 0 AND COALESCE("rate", 0) >= 0')
@Index('IDX_payroll_input_run_employee_concept', ['runId', 'employeeId', 'conceptCode'], {
  unique: true,
})
export class PayrollInput extends BaseEntity {
  @Column({ name: 'run_id', type: 'uuid' })
  runId: string;

  @ManyToOne('PayrollRun', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id', foreignKeyConstraintName: 'FK_payroll_input_run' })
  run: unknown;

  @Column({ name: 'employee_id', type: 'uuid' })
  employeeId: string;

  /**
   * The employee, as a constraint (QA lifecycle audit). Payroll history is a legal record: employees
   * are terminated and soft-deleted, never physically removed while a payslip names them. Checked
   * at commit, so deleting the whole tenant still cascades.
   */
  @ManyToOne('Employee', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'employee_id', foreignKeyConstraintName: 'FK_payroll_inputs_employee' })
  employee?: unknown;

  /** The concept this input feeds, by its stable code (e.g. `HE35`, `BONO`, `LOAN`). */
  @Column({ name: 'concept_code' })
  conceptCode: string;

  /** For FIXED concepts — the amount. */
  @Column({ name: 'amount', type: 'numeric', precision: 14, scale: 2, nullable: true, transformer: numericTransformer })
  amount: number | null;

  /** For HOURLY concepts — the number of hours. */
  @Column({ name: 'quantity', type: 'numeric', precision: 12, scale: 4, nullable: true, transformer: numericTransformer })
  quantity: number | null;

  /** Overrides the concept's own rate/premium when set (PERCENTAGE fraction or HOURLY multiplier). */
  @Column({ name: 'rate', type: 'numeric', precision: 9, scale: 6, nullable: true, transformer: numericTransformer })
  rate: number | null;

  @Column({ name: 'note', type: 'varchar', nullable: true })
  note: string | null;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_payroll_inputs_organization')
  organization?: TenantRef;
}
