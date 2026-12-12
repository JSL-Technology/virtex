import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { FiscalSubmission } from './fiscal-submission.entity';
import { Invoice } from '../../invoices/entities/invoice.entity';

/** How a rejected document was dealt with. */
export enum FiscalRejectionResolution {
  /** The same sale went to the authority again, as a new e-CF (corrected, under a number it may carry). */
  REISSUED = 'REISSUED',
  /** The document was undone: its entries reversed, its stock returned, its number given back if unspent. */
  ANNULLED = 'ANNULLED',
}

/**
 * One rejected attempt to declare a document, kept as it was sent and answered (audit 2026-12-12,
 * N-02).
 *
 * The authority's rejection voids the document — «no se considerará válido» — and the issuer must
 * make «un nuevo e-CF» (*Informe Técnico e-CF*, §4). The submission is reset to carry that new
 * document; what was rejected stays here, because it is evidence of what was declared and when,
 * held for the same retention period as the submission itself (trigger
 * `trg_fiscal_submission_rejections_fiscal_retention`).
 */
@Entity({ name: 'fiscal_submission_rejections' })
@Index('IDX_fiscal_submission_rejections_submission', ['submissionId', 'rejectedAt'])
@Index('IDX_fiscal_submission_rejections_invoice', ['invoiceId'], { where: '"invoice_id" IS NOT NULL' })
@Check('CHK_fiscal_submission_rejections_resolution', `"resolution" IS NULL OR "resolution" IN ('REISSUED', 'ANNULLED')`)
@Check('CHK_fiscal_submission_rejections_one_document', `num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id") = 1`)
@Check('CHK_fiscal_submission_rejections_resolved', `("resolution" IS NULL) = ("resolved_at" IS NULL)`)
export class FiscalSubmissionRejection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_organization' })
  organization?: unknown;

  @Column({ name: 'submission_id', type: 'uuid' })
  submissionId: string;

  @ManyToOne(() => FiscalSubmission, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'submission_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_submission' })
  submission?: FiscalSubmission;

  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  invoiceId: string | null;

  @ManyToOne(() => Invoice, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_invoice' })
  invoice?: Invoice;

  @Column({ name: 'pos_sale_id', type: 'uuid', nullable: true })
  posSaleId: string | null;

  // By name: the entity is the POS's.
  @ManyToOne('PosSale', { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pos_sale_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_pos_sale' })
  posSale?: unknown;

  @Column({ name: 'pos_sale_return_id', type: 'uuid', nullable: true })
  posSaleReturnId: string | null;

  @ManyToOne('PosSaleReturn', { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pos_sale_return_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_pos_sale_return' })
  posSaleReturn?: unknown;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 64, nullable: true })
  fiscalNumber: string | null;

  @Column({ name: 'document_type', type: 'varchar', length: 8, nullable: true })
  documentType: string | null;

  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId: string | null;

  @Column({ name: 'document_key', type: 'varchar', length: 128, nullable: true })
  documentKey: string | null;

  /** The signed document the authority rejected, exactly as it was sent. */
  @Column({ type: 'text', nullable: true })
  payload: string | null;

  /** The authority's messages, verbatim. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  messages: string[];

  @Column({ type: 'jsonb', nullable: true })
  response: unknown;

  /**
   * The authority's `secuenciaUtilizada`: false, the rejected number may be issued again; true, it
   * is spent; null, the authority did not say, and the number is treated as spent.
   */
  @Column({ name: 'sequence_consumed', type: 'boolean', nullable: true })
  sequenceConsumed: boolean | null;

  @Column({ name: 'rejected_at', type: 'timestamptz' })
  rejectedAt: Date;

  @Column({ type: 'varchar', length: 16, nullable: true })
  resolution: FiscalRejectionResolution | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  /** The number the new document carries, when reissued. */
  @Column({ name: 'resolved_fiscal_number', type: 'varchar', length: 64, nullable: true })
  resolvedFiscalNumber: string | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  /** Why, in the words of whoever resolved it: what was corrected, or why it was annulled. */
  @Column({ name: 'resolution_reason', type: 'text', nullable: true })
  resolutionReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
