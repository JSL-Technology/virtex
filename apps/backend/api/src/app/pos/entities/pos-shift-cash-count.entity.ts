import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { PosShift } from './pos-shift.entity';

/** When the drawer was counted: the float handed over at opening, or the cash-up at closing. */
export enum PosCashCountStage {
  OPENING = 'OPENING',
  CLOSING = 'CLOSING',
}

/**
 * How many of one note or coin a drawer held when it was counted (doc 15, V5). Migration
 * `PosCashCounts1790190000000` explains why.
 *
 * Written once, with the shift's opening or closing, in the same transaction; never changed after.
 * The lines of a stage add up to the shift's `openingBalance` or `closingBalance`.
 */
@Entity({ name: 'pos_shift_cash_counts' })
@Check('CHK_pos_shift_cash_counts_stage', `"stage" IN ('OPENING', 'CLOSING')`)
@Check('CHK_pos_shift_cash_counts_form', `"form" IN ('NOTE', 'COIN')`)
@Check('CHK_pos_shift_cash_counts_denomination', `"denomination" > 0`)
@Check('CHK_pos_shift_cash_counts_quantity', `"quantity" > 0`)
@Index('UQ_pos_shift_cash_counts_line', ['shiftId', 'stage', 'form', 'denomination'], { unique: true })
@Index('IDX_pos_shift_cash_counts_org_shift', ['organizationId', 'shiftId'])
export class PosShiftCashCount {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_pos_shift_cash_counts' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_pos_shift_cash_counts_organization')
  organization?: TenantRef;

  @Column({ name: 'shift_id', type: 'uuid' })
  shiftId: string;

  @ManyToOne(() => PosShift, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'shift_id', foreignKeyConstraintName: 'FK_pos_shift_cash_counts_shift' })
  shift?: PosShift;

  @Column({ type: 'varchar', length: 8 })
  stage: PosCashCountStage;

  @Column({ type: 'varchar', length: 4 })
  form: 'NOTE' | 'COIN';

  /** The face value, in the currency's major unit. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull })
  denomination: number;

  @Column({ type: 'int' })
  quantity: number;

  /** Who counted it: the cashier at the till, or the supervisor who closed the shift. */
  @Column({ name: 'counted_by', type: 'uuid', nullable: true })
  countedBy: string | null;

  @CreateDateColumn({ name: 'counted_at', type: 'timestamptz' })
  countedAt: Date;
}
