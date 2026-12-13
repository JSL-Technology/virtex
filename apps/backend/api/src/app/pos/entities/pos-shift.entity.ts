import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import {
  numericTransformer,
  numericTransformerNotNull,
} from '../../common/database/numeric.transformer';
import { Organization } from '../../organizations/entities/organization.entity';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';

export enum PosShiftStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

/**
 * A till session on one terminal: who opened it, with how much float, and what it took.
 *
 * The consolidation of special-enigma's `PosShift` onto the platform's TypeORM + tenant model.
 * Tenant-scoped by `organizationId`; a terminal may have at most one OPEN shift at a time, which
 * the service enforces before a sale is allowed — a sale outside an open shift has nowhere to be
 * counted and no one accountable for the drawer.
 */
@Index('IDX_pos_shifts_org_branch', ['organizationId', 'branchId'])
@Entity({ name: 'pos_shifts' })
@Index('IDX_pos_shifts_org_terminal_status', ['organizationId', 'terminalId', 'status'])
// One open shift per terminal, enforced by the database (see PosServerAuthority1789007200000).
@Index('UQ_pos_shifts_open_terminal', ['organizationId', 'terminalId'], {
  unique: true,
  where: `"status" = 'OPEN'`,
})
export class PosShift {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * `uuid`, and the index and the foreign key are named.
   *
   * The migration built this column as `uuid NOT NULL` with `FK_pos_shifts_organization` and
   * `IDX_pos_shifts_org`; the entity said `@Column()`, which reflect-metadata resolves to
   * `varchar` and TypeORM names indexes by hash. `check:schema-drift` therefore proposed dropping
   * and re-adding the column — losing every shift — and renaming both objects, on every run.
   */
  @Index('IDX_pos_shifts_org')
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** The branch this was issued from — see `IssuedAtBranch`. Null for a company without branches, and for documents that predate them. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId: string | null;

  @IssuedAtBranch('FK_pos_shifts_branch')
  branch?: BranchRef | null;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'organization_id',
    foreignKeyConstraintName: 'FK_pos_shifts_organization',
  })
  organization: Organization;

  @Column({ length: 120 })
  terminalId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  openingBalance: number;

  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    transformer: numericTransformer,
    nullable: true,
  })
  closingBalance: number | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  salesTotal: number;

  @Column({ type: 'int', default: 0 })
  salesCount: number;

  /** Takings that went into the drawer: the part of `salesTotal` paid in cash. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  cashSalesTotal: number;

  /** Sales voided on this shift, kept apart from the takings so the report shows both. */
  @Column({ name: 'voided_total', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  voidedTotal: number;

  @Column({ name: 'voided_count', type: 'int', default: 0 })
  voidedCount: number;

  /** Returns refunded on this shift (credit notes of till sales), whatever shift the sale was on. */
  @Column({ name: 'refunds_total', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  refundsTotal: number;

  @Column({ name: 'refunds_count', type: 'int', default: 0 })
  refundsCount: number;

  /** The part of `refundsTotal` paid out of this drawer in cash. */
  @Column({ name: 'cash_refunds_total', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  cashRefundsTotal: number;

  /** What the drawer should hold at close: opening float plus cash takings, less cash refunded. Set when it closes. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformer, nullable: true })
  expectedBalance: number | null;

  /** Counted minus expected. Negative is a shortfall. Set when the shift closes. */
  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformer, nullable: true })
  closingVariance: number | null;

  /** The cashier's explanation of a variance; required when there is one (QA R3-B09). */
  @Column({ name: 'closing_notes', type: 'varchar', length: 500, nullable: true })
  closingNotes: string | null;

  /**
   * The entry that brought the cash account to what was counted: the variance against the cash
   * over and short account (audit 2026-11-07, INV-03). Null when the count matched.
   */
  @Column({ name: 'variance_journal_entry_id', type: 'uuid', nullable: true })
  varianceJournalEntryId: string | null;

  // A relation so the foreign key is part of the model (`check:schema-drift`). `SET NULL`: removing
  // an entry must never remove the shift that produced it.
  @ManyToOne('JournalEntry', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'variance_journal_entry_id', foreignKeyConstraintName: 'FK_pos_shifts_variance_journal_entry' })
  varianceJournalEntry?: unknown;

  /** Who closed it — the cashier who opened it, or a supervisor holding `pos:manage_shifts`. */
  @Column({ type: 'uuid', nullable: true })
  closedById: string | null;

  @Column({ type: 'enum', enum: PosShiftStatus, default: PosShiftStatus.OPEN })
  status: PosShiftStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  openedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;
}
