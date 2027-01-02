import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Since when a number that may only be declared void counts as lapsed. A version that does not know
 * `voidOnly`, back after a rollback, would issue it again; a lapsed one no version takes.
 */
export const NEVER_VALID = '1900-01-01';

/**
 * A fiscal number the authority rejected without consuming it (`secuenciaUtilizada = false`), given
 * back when the document that carried it was annulled (audit 2026-12-12, N-02).
 *
 * The DGII lets such a number be used again; leaving it unissued would open a gap in the range that
 * the taxpayer must then explain or annul. `FiscalRangeService.drawNext` hands out a free number
 * from here before it advances the range, under `FOR UPDATE SKIP LOCKED`, so two issuances never
 * take the same one. One the company will not use is declared void instead (QA-15), as is one a lost
 * till may have used (`voidOnly`).
 */
@Entity({ name: 'fiscal_reusable_numbers' })
@Index('UQ_fiscal_reusable_numbers_number', ['organizationId', 'fiscalNumber'], { unique: true })
@Index('IDX_fiscal_reusable_numbers_free', ['organizationId', 'countryCode', 'documentType', 'sequence'], {
  where: '"reused_at" IS NULL AND "voided_at" IS NULL',
})
@Check('CHK_fiscal_reusable_numbers_one_fate', `"reused_at" IS NULL OR "voided_at" IS NULL`)
@Check('CHK_fiscal_reusable_numbers_recovered', `"recovered_to" IS NULL OR "void_only"`)
@Check('CHK_fiscal_reusable_numbers_void_only_lapsed', `NOT "void_only" OR ("valid_until" IS NOT NULL AND "valid_until" = '1900-01-01')`)
export class FiscalReusableNumber {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_reusable_numbers_organization' })
  organization?: unknown;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ name: 'document_type', type: 'varchar', length: 8 })
  documentType: string;

  @Column({ type: 'varchar', length: 16, default: '' })
  series: string;

  /** The bare number, as the range counts it (bigint: read back as a string). */
  @Column({ type: 'bigint' })
  sequence: string;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 64 })
  fiscalNumber: string;

  /** The last day it may be issued: {@link NEVER_VALID} for one that may only be declared void. */
  @Column({ name: 'valid_until', type: 'date', nullable: true })
  validUntil: string | null;

  @Column({ name: 'released_at', type: 'timestamptz', default: () => 'now()' })
  releasedAt: Date;

  @Column({ name: 'released_from_submission_id', type: 'uuid', nullable: true })
  releasedFromSubmissionId: string | null;

  @Column({ name: 'reused_at', type: 'timestamptz', nullable: true })
  reusedAt: Date | null;

  /** When the company closed it to declare it void: it is never handed out from then on. */
  @Column({
    name: 'voided_at',
    type: 'timestamptz',
    nullable: true,
    comment: 'When the company closed the number to declare it void to its authority; it is never handed out from then on.',
  })
  voidedAt: Date | null;

  /**
   * It may be on a document nobody has received (a till given up for lost, R-05): the company may
   * declare it void, and no document ever takes it.
   */
  @Column({
    name: 'void_only',
    type: 'boolean',
    default: false,
    comment: 'The number may be on a document nobody has received (a lost till): it may be declared void, never issued.',
  })
  voidOnly: boolean;

  /** Set aside after a restore (`einvoicing/recovery/lost-fiscal-numbers.ts`), and to which instant. */
  @Column({
    name: 'recovered_to',
    type: 'timestamptz',
    nullable: true,
    comment:
      'The database was restored to this instant, and a document lost with it may carry the number: it may be declared void once the authority does not have it, never issued.',
  })
  recoveredTo: Date | null;
}
