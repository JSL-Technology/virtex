import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type { LocalizedName } from '@virtex/shared/types';
import { TenantOwned, type TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { NameTranslationsCheck, NameTranslationsColumn } from '../../common/database/name-translations.column';

/**
 * A payment term of the company: when its documents fall due, in how many parts (ARQ-11).
 *
 * Referenced by customers, suppliers and the documents that fall due; one may be the company's
 * default. Never deleted while anything references it (the foreign keys RESTRICT): a term in use is
 * deactivated instead, so the documents that carry it keep saying what they were sold on. Whether
 * its installments total 100 % is held by a deferred trigger (migration PaymentTerms).
 */
@Entity({ name: 'payment_terms' })
@NameTranslationsCheck('payment_terms')
@Check('CHK_payment_terms_code', `"code" ~ '^[A-Z0-9][A-Z0-9_-]*$'`)
@Check('CHK_payment_terms_default_active', `NOT "is_default" OR "is_active"`)
@Check(
  'CHK_payment_terms_discount',
  `("early_discount_percentage" IS NULL AND "early_discount_days" IS NULL) OR ("early_discount_percentage" > 0 AND "early_discount_percentage" < 100 AND "early_discount_days" >= 0)`,
)
@Index('UQ_payment_terms_code', ['organizationId', 'code'], { unique: true })
@Index('UQ_payment_terms_default', ['organizationId'], { unique: true, where: '"is_default"' })
export class PaymentTerm {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_payment_terms' })
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @TenantOwned('FK_payment_terms_organization')
  organization?: TenantRef;

  @Column({ type: 'varchar', length: 20 })
  code!: string;

  /** In the books' language; the others in `nameTranslations`. */
  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @NameTranslationsColumn()
  nameTranslations!: LocalizedName;

  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault!: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'early_discount_percentage', type: 'decimal', precision: 5, scale: 2, nullable: true, transformer: numericTransformer })
  earlyDiscountPercentage!: number | null;

  @Column({ name: 'early_discount_days', type: 'int', nullable: true })
  earlyDiscountDays!: number | null;

  @OneToMany(() => PaymentTermInstallmentRow, (row) => row.paymentTerm, { cascade: true })
  installments!: PaymentTermInstallmentRow[];

  @VersionColumn({ default: 1 })
  version!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'payment_term_installments' })
@Check('CHK_payment_term_installments_percentage', `"percentage" > 0 AND "percentage" <= 100`)
@Check('CHK_payment_term_installments_days', `"due_days" >= 0 AND "due_days" <= 3650`)
@Check('CHK_payment_term_installments_sequence', `"sequence" >= 1`)
@Index('UQ_payment_term_installments_sequence', ['paymentTermId', 'sequence'], { unique: true })
@Index('UQ_payment_term_installments_days', ['paymentTermId', 'dueDays'], { unique: true })
export class PaymentTermInstallmentRow {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_payment_term_installments' })
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @TenantOwned('FK_payment_term_installments_organization')
  organization?: TenantRef;

  @Column({ name: 'payment_term_id', type: 'uuid' })
  paymentTermId!: string;

  @ManyToOne(() => PaymentTerm, (term) => term.installments, { onDelete: 'CASCADE', orphanedRowAction: 'delete' })
  @JoinColumn({ name: 'payment_term_id', foreignKeyConstraintName: 'FK_payment_term_installments_term' })
  paymentTerm?: PaymentTerm;

  @Column({ type: 'smallint' })
  sequence!: number;

  @Column({ type: 'decimal', precision: 5, scale: 2, transformer: numericTransformerNotNull })
  percentage!: number;

  @Column({ name: 'due_days', type: 'int' })
  dueDays!: number;
}

export type PaymentTermExceptionReason = 'TEXT_NOT_UNDERSTOOD' | 'TEXT_CONTRADICTS_DAYS' | 'DAYS_FROM_TEXT';

/** What the ARQ-11 normalisation could not explain, kept for a person to review and mark resolved. */
@Entity({ name: 'payment_term_migration_exceptions' })
@Check('CHK_payment_term_migration_exceptions_party', `"party_type" IN ('CUSTOMER', 'SUPPLIER')`)
@Check('CHK_payment_term_migration_exceptions_reason', `"reason" IN ('TEXT_NOT_UNDERSTOOD', 'TEXT_CONTRADICTS_DAYS', 'DAYS_FROM_TEXT')`)
@Index('IDX_payment_term_migration_exceptions_open', ['organizationId'], { where: '"resolved_at" IS NULL' })
/** One open report per party: a later sentence that is not understood updates it. */
@Index('UQ_payment_term_migration_exceptions_open_party', ['partyType', 'partyId'], { unique: true, where: '"resolved_at" IS NULL' })
export class PaymentTermMigrationException {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_payment_term_migration_exceptions' })
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @TenantOwned('FK_payment_term_migration_exceptions_organization')
  organization?: TenantRef;

  @Column({ name: 'party_type', type: 'varchar', length: 10 })
  partyType!: 'CUSTOMER' | 'SUPPLIER';

  @Column({ name: 'party_id', type: 'uuid' })
  partyId!: string;

  @Column({ name: 'party_name', type: 'varchar', length: 255, nullable: true })
  partyName!: string | null;

  @Column({ name: 'original_text', type: 'varchar', length: 255, nullable: true })
  originalText!: string | null;

  @Column({ name: 'original_days', type: 'int', nullable: true })
  originalDays!: number | null;

  @Column({ name: 'assigned_term_id', type: 'uuid', nullable: true })
  assignedTermId!: string | null;

  @ManyToOne(() => PaymentTerm, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigned_term_id', foreignKeyConstraintName: 'FK_payment_term_migration_exceptions_term' })
  assignedTerm?: PaymentTerm | null;

  @Column({ type: 'varchar', length: 30 })
  reason!: PaymentTermExceptionReason;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
