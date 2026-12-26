import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { FiscalSubmission } from './fiscal-submission.entity';

/**
 * One change of a document's state with its authority: status, tracking handle, review mark or
 * retransmission authorization (audit 2026-12-13, H-02).
 *
 * Written by the database (`trg_fiscal_submissions_transition`), never by the application, so no
 * code path can change a document's state without leaving the fact behind; append-only
 * (`trg_fiscal_submission_transitions_immutable`) and held for the fiscal retention period. The
 * actor and reason are the ones the change was made under (`virtex.fiscal_transition_actor` /
 * `_reason`); a change the system made on its own has no actor and its error key as the reason.
 */
@Entity({ name: 'fiscal_submission_transitions' })
@Index('IDX_fiscal_submission_transitions_submission', ['organizationId', 'submissionId', 'createdAt'])
export class FiscalSubmissionTransition {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_submission_transitions_organization' })
  organization?: unknown;

  @Column({ name: 'submission_id', type: 'uuid' })
  submissionId: string;

  @ManyToOne(() => FiscalSubmission, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submission_id', foreignKeyConstraintName: 'FK_fiscal_submission_transitions_submission' })
  submission?: FiscalSubmission;

  @Column({ name: 'from_status', type: 'varchar', length: 32, nullable: true })
  fromStatus?: string | null;

  @Column({ name: 'to_status', type: 'varchar', length: 32 })
  toStatus: string;

  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId?: string | null;

  /** The claim the change was made under. */
  @Column({ type: 'int', default: 0 })
  attempt: number;

  @Column({ type: 'text', nullable: true })
  reason?: string | null;

  /** The person who made the change; null when the system did. */
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId?: string | null;

  @Column({ name: 'review_required', type: 'boolean', default: false })
  reviewRequired: boolean;

  @Column({ type: 'jsonb', nullable: true })
  evidence?: Record<string, unknown> | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'clock_timestamp()', insert: false, update: false })
  createdAt: Date;
}
