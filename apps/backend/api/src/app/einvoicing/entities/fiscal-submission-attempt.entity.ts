import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { FiscalEnvironment } from '@virtex/shared/types';
import { FiscalNotice, FiscalSubmission } from './fiscal-submission.entity';

/** What an exchange with the authority was. */
export enum FiscalAttemptKind {
  /** The document was (or was about to be) sent. */
  TRANSMIT = 'TRANSMIT',
  /** The authority was asked for its verdict on a document it received. */
  STATUS = 'STATUS',
}

/**
 * What is known of whether a request reached the authority.
 *
 * - `NOT_DELIVERED`: it certainly did not — refused before it left, a connection never made, a token
 *   the authority rejected, the authority's own «too many requests». Sending again cannot duplicate.
 * - `DELIVERED`: the authority answered it.
 * - `UNKNOWN`: it may have — a timeout after the request left, a reset connection, a 5xx, a process
 *   that died mid-exchange (an attempt left open). The document may be at the authority.
 */
export enum FiscalDelivery {
  NOT_DELIVERED = 'NOT_DELIVERED',
  DELIVERED = 'DELIVERED',
  UNKNOWN = 'UNKNOWN',
}

/**
 * One exchange with the authority (audit 2026-12-13, H-02).
 *
 * Opened BEFORE the request leaves — by a fenced write that only the worker holding the claim can
 * make — and closed with what is known of the delivery. An open row is itself evidence: the process
 * that opened it may have sent the document and died before it could say so, so the next attempt
 * treats it as possibly delivered and reconciles before sending anything. Unique per submission,
 * claim (`attempt`) and kind: one claim transmits at most once.
 */
@Entity({ name: 'fiscal_submission_attempts' })
@Index('UQ_fiscal_submission_attempts_claim', ['submissionId', 'attempt', 'kind'], { unique: true })
@Index('IDX_fiscal_submission_attempts_submission', ['organizationId', 'submissionId', 'startedAt'])
@Index('IDX_fiscal_submission_attempts_open', ['organizationId', 'startedAt'], { where: '"finished_at" IS NULL' })
@Check('CHK_fiscal_submission_attempts_message_codes', `jsonb_typeof("message_codes") = 'object'`)
@Check('CHK_fiscal_submission_attempts_kind', `"kind" IN ('TRANSMIT', 'STATUS')`)
@Check('CHK_fiscal_submission_attempts_delivery', `"delivery" IS NULL OR "delivery" IN ('NOT_DELIVERED', 'DELIVERED', 'UNKNOWN')`)
@Check('CHK_fiscal_submission_attempts_closed', `("finished_at" IS NULL) = ("delivery" IS NULL)`)
@Check('CHK_fiscal_submission_attempts_attempt', `"attempt" >= 1`)
export class FiscalSubmissionAttempt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_submission_attempts_organization' })
  organization?: unknown;

  @Column({ name: 'submission_id', type: 'uuid' })
  submissionId: string;

  @ManyToOne(() => FiscalSubmission, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submission_id', foreignKeyConstraintName: 'FK_fiscal_submission_attempts_submission' })
  submission?: FiscalSubmission;

  /** The claim this exchange was made under (`fiscal_submissions.attempts` when it was claimed). */
  @Column({ type: 'int' })
  attempt: number;

  @Column({ type: 'varchar', length: 16 })
  kind: FiscalAttemptKind;

  /** The authority environment the request went to. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  environment?: FiscalEnvironment | null;

  /** The digest of the document sent, so what was sent can be told from what is stored. */
  @Column({ name: 'payload_sha256', type: 'varchar', length: 64, nullable: true })
  payloadSha256?: string | null;

  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'now()' })
  startedAt: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt?: Date | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  delivery?: FiscalDelivery | null;

  /** The outcome as the regime classified it: `ACCEPTED`, `UNKNOWN`, `CONTINGENCY`… */
  @Column({ type: 'varchar', length: 32, nullable: true })
  outcome?: string | null;

  @Column({ name: 'http_status', type: 'int', nullable: true })
  httpStatus?: number | null;

  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId?: string | null;

  /** Who authorized this transmission, when it resent a document whose fate was unknown. */
  @Column({ name: 'authorized_by', type: 'uuid', nullable: true })
  authorizedBy?: string | null;

  /** What the decision was based on: the lookups made and what they answered, the error. No secrets. */
  @Column({ type: 'jsonb', nullable: true })
  evidence?: Record<string, unknown> | null;

  /** What the authority said in this exchange, verbatim; empty where it said nothing or was not reached (QA-25). */
  @Column({ type: 'jsonb', default: () => `'[]'`, comment: 'What the authority said in this exchange, verbatim; empty where it said nothing or was not reached.' })
  messages: string[];

  /** The authority's own code beside each of those messages, by the message's text, where its answer carried one. */
  @Column({ name: 'message_codes', type: 'jsonb', default: () => `'{}'`, comment: "The authority's own code beside each of its messages, by the message's text, as its answer carried it; empty where it carried none." })
  messageCodes: Record<string, string>;

  /** What this application had to say of the exchange (the authority was unreachable, a lookup failed…). */
  @Column({ type: 'jsonb', nullable: true, comment: "This application's own notice on the exchange (catalogue key and params), never the authority's words." })
  notice?: FiscalNotice | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
