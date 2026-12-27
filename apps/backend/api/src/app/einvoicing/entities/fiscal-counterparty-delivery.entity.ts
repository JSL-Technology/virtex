import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { FiscalDocumentEvent } from './fiscal-document-event.entity';
import { FiscalSubmission } from './fiscal-submission.entity';

/**
 * Where a delivery to the counterparty's own electronic service stands: a filed document to its
 * buyer (audit 2026-12-12, N-01), or the company's verdict on a received one to its issuer (QA-16).
 *
 * | Status | Meaning |
 * |---|---|
 * | `PENDING` | Due to be sent, now or at `nextAttemptAt` |
 * | `DELIVERED` | The counterparty's service acknowledged it as received |
 * | `NOT_RECEIVED` | The counterparty's service answered that it did not receive it, with a reason code where it gives one |
 * | `NOT_ELECTRONIC` | The counterparty is not in the authority's directory: a buyer gets the printed representation |
 * | `SKIPPED` | Nothing to deliver to in this environment (no directory, no buyer identifier) |
 * | `FAILED` | Every attempt failed; surfaced for a person to look at, and retryable on demand |
 */
export enum CounterpartyDeliveryStatus {
  PENDING = 'PENDING',
  DELIVERED = 'DELIVERED',
  NOT_RECEIVED = 'NOT_RECEIVED',
  NOT_ELECTRONIC = 'NOT_ELECTRONIC',
  SKIPPED = 'SKIPPED',
  FAILED = 'FAILED',
}

@Entity({ name: 'fiscal_counterparty_deliveries' })
@Check(
  'CHK_fiscal_counterparty_deliveries_status',
  `"status" IN ('PENDING', 'DELIVERED', 'NOT_RECEIVED', 'NOT_ELECTRONIC', 'SKIPPED', 'FAILED')`,
)
@Check('CHK_fiscal_counterparty_deliveries_delivered', `("status" = 'DELIVERED') = ("delivered_at" IS NOT NULL)`)
@Check('CHK_fiscal_counterparty_deliveries_subject', `num_nonnulls("submission_id", "event_id") = 1`)
@Index('UQ_fiscal_counterparty_deliveries_submission', ['organizationId', 'submissionId'], { unique: true })
@Index('UQ_fiscal_counterparty_deliveries_event', ['organizationId', 'eventId'], { unique: true })
@Index('IDX_fiscal_counterparty_deliveries_due', ['organizationId', 'nextAttemptAt'], { where: `"status" = 'PENDING'` })
export class FiscalCounterpartyDelivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_counterparty_deliveries_organization' })
  organization?: unknown;

  /** The filed document delivered; null when the delivery is of a declaration. */
  @Column({ name: 'submission_id', type: 'uuid', nullable: true })
  submissionId: string | null;

  @ManyToOne(() => FiscalSubmission, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'submission_id', foreignKeyConstraintName: 'FK_fiscal_counterparty_deliveries_submission' })
  submission?: FiscalSubmission | null;

  /** The declaration delivered — a verdict on the counterparty's document; null for a filed document. */
  @Column({
    name: 'event_id',
    type: 'uuid',
    nullable: true,
    comment: "The declaration delivered (a verdict on the counterparty's document); null when a filed document is.",
  })
  eventId: string | null;

  @ManyToOne(() => FiscalDocumentEvent, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'event_id', foreignKeyConstraintName: 'FK_fiscal_counterparty_deliveries_event' })
  event?: FiscalDocumentEvent | null;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 64 })
  fiscalNumber: string;

  @Column({ name: 'document_type', type: 'varchar', length: 8, nullable: true })
  documentType: string | null;

  /** The counterparty's identifier, digits only, as the document or the declaration states it. */
  @Column({ name: 'counterparty_tax_id', type: 'varchar', length: 32, nullable: true })
  counterpartyTaxId: string | null;

  /** The counterparty's name as the authority's directory lists it. */
  @Column({ name: 'counterparty_name', type: 'varchar', length: 255, nullable: true })
  counterpartyName: string | null;

  @Column({ type: 'varchar', length: 16, default: CounterpartyDeliveryStatus.PENDING })
  status: CounterpartyDeliveryStatus;

  /** The reception address the document was last sent to. */
  @Column({ type: 'text', nullable: true })
  endpoint: string | null;

  /** The buyer's acknowledgement as received, signed: the evidence that it holds the document. */
  @Column({ type: 'text', nullable: true })
  acknowledgement: string | null;

  /** Why the buyer did not receive it, in the regime's own codes (ARECF `CodigoMotivoNoRecibido`). */
  @Column({ name: 'reason_code', type: 'varchar', length: 8, nullable: true })
  reasonCode: string | null;

  /** Whether the acknowledgement's signature verified, and was the buyer's. */
  @Column({ name: 'acknowledgement_verified', type: 'boolean', nullable: true })
  acknowledgementVerified: boolean | null;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt: Date | null;

  @Column({ type: 'jsonb', default: () => `'[]'` })
  messages: string[];

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  /**
   * Set while an attempt is in flight, cleared when it settles. `nextAttemptAt` alone cannot say
   * whether a future time is a lease or a backoff, and a manual retry must not cut a lease short:
   * it would send the document a second time while the first request is still running.
   */
  @Column({ name: 'leased_until', type: 'timestamptz', nullable: true })
  leasedUntil: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
