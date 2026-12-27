import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { FiscalRefusal, FiscalSubmission } from './fiscal-submission.entity';
import { Invoice } from '../../invoices/entities/invoice.entity';

/**
 * Why the authority holds no valid document under the number (QA-05): it rejected it, or it never
 * received it — refused before it was sent, or held back for a person before anything left.
 */
export enum UnreceivedCause {
  REJECTED = 'REJECTED',
  NEVER_DELIVERED = 'NEVER_DELIVERED',
}

/** How a rejected document was dealt with. */
export enum FiscalRejectionResolution {
  /** The same sale went to the authority again, as a new e-CF (corrected, under a number it may carry). */
  REISSUED = 'REISSUED',
  /** The document was undone: its entries reversed, its stock returned, its number given back if unspent. */
  ANNULLED = 'ANNULLED',
}

/**
 * One attempt to declare a document that the authority does not hold, kept as it was sent and
 * answered (audit 2026-12-12, N-02) — or, for one it never received, as it was refused (`cause`,
 * QA-05).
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
@Index('IDX_fiscal_submission_rejections_vendor_bill', ['vendorBillId'], { where: '"vendor_bill_id" IS NOT NULL' })
@Check('CHK_fiscal_submission_rejections_message_codes', `jsonb_typeof("message_codes") = 'object'`)
@Check('CHK_fiscal_submission_rejections_resolution', `"resolution" IS NULL OR "resolution" IN ('REISSUED', 'ANNULLED')`)
@Check('CHK_fiscal_submission_rejections_one_document', `num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id", "vendor_bill_id") = 1`)
@Check('CHK_fiscal_submission_rejections_resolved', `("resolution" IS NULL) = ("resolved_at" IS NULL)`)
@Check('CHK_fiscal_submission_rejections_cause', `"cause" IN ('REJECTED', 'NEVER_DELIVERED')`)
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

  @ManyToOne(() => FiscalSubmission, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'submission_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_submission' })
  submission?: FiscalSubmission;

  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  invoiceId: string | null;

  @ManyToOne(() => Invoice, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_invoice' })
  invoice?: Invoice;

  @Column({ name: 'pos_sale_id', type: 'uuid', nullable: true })
  posSaleId: string | null;

  // By name: the entity is the POS's.
  @ManyToOne('PosSale', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'pos_sale_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_pos_sale' })
  posSale?: unknown;

  @Column({ name: 'pos_sale_return_id', type: 'uuid', nullable: true })
  posSaleReturnId: string | null;

  @ManyToOne('PosSaleReturn', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'pos_sale_return_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_pos_sale_return' })
  posSaleReturn?: unknown;

  /** The purchase whose self-issued document was rejected (QA-01). */
  @Column({ name: 'vendor_bill_id', type: 'uuid', nullable: true })
  vendorBillId: string | null;

  // By name: the entity is Accounts Payable's (verify:boundaries).
  @ManyToOne('VendorBill', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'vendor_bill_id', foreignKeyConstraintName: 'FK_fiscal_submission_rejections_vendor_bill' })
  vendorBill?: unknown;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 64, nullable: true })
  fiscalNumber: string | null;

  @Column({ name: 'document_type', type: 'varchar', length: 8, nullable: true })
  documentType: string | null;

  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId: string | null;

  @Column({ name: 'document_key', type: 'varchar', length: 128, nullable: true })
  documentKey: string | null;

  /** Whether the authority rejected it, or never received it. */
  @Column({ type: 'varchar', length: 16, default: UnreceivedCause.REJECTED })
  cause: UnreceivedCause;

  /** The signed document the authority rejected, exactly as it was sent. */
  @Column({ type: 'text', nullable: true })
  payload: string | null;

  /** The authority's messages, verbatim. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  messages: string[];

  /** The authority's own code beside each of those messages, by the message's text, where its answer carried one. */
  @Column({ name: 'message_codes', type: 'jsonb', default: () => `'{}'`, comment: "The authority's own code beside each of its messages, by the message's text, as its answer carried it; empty where it carried none." })
  messageCodes: Record<string, string>;

  /** Why the regime refused to build it, for a document the authority never received. */
  @Column({ type: 'jsonb', nullable: true })
  refusal: FiscalRefusal | null;

  @Column({ type: 'jsonb', nullable: true })
  response: unknown;

  /**
   * The authority's `secuenciaUtilizada`: false, the rejected number may be issued again; true, it
   * is spent; null, the authority did not say, and the number is treated as spent.
   */
  @Column({ name: 'sequence_consumed', type: 'boolean', nullable: true })
  sequenceConsumed: boolean | null;

  /** When the authority rejected it; for one it never received, when it was last refused or held back. */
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
