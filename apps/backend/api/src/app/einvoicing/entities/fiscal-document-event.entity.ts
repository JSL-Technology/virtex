import { NotAudited } from '../../audit/audited.decorator';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  VersionColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Organization } from '../../organizations/entities/organization.entity';
import { FiscalSubmissionStatus, StoredFiscalNotice } from './fiscal-submission.entity';
import { ReceivedFiscalDocument } from './received-fiscal-document.entity';

/**
 * Something a taxpayer tells its authority ABOUT documents, rather than a document itself.
 *
 * Every electronic-invoicing regime has these, and they are not the same thing as a submission: a
 * submission says where one document stands, an event is a declaration that refers to documents —
 * one the counterparty issued, or numbers that will never be used.
 *
 * | Event | Dominican Republic | Elsewhere |
 * |---|---|---|
 * | A counterparty's verdict on a document issued to them | Aprobación Comercial (ACECF) | Manifestação do destinatário (BR), acuse de recibo y aceptación (CO), aceptación de cancelación (MX) |
 * | Authorised numbers that will never be used | Anulación de e-NCF (ANECF) | Comunicación de baja (PE), inutilização de numeração (BR) |
 *
 * The table was `ecf_lifecycle_messages`, with the DGII's vocabulary in its columns (`issuer_rnc`,
 * `ncf`, `ecf_type`, `signed_xml`, `track_id`, `dgii_response`) and the DGII's own codes as the
 * values of `verdict` (`1`, `2`). The event is the same fact in every market, so the columns say
 * what it is and the authority's codes are written by the market that owns them
 * (`counterpartyVerdictCodeFor`). Which regime an event belongs to is recorded, as it is for a
 * submission.
 */
export enum FiscalDocumentEventKind {
  /**
   * The verdict of whoever RECEIVED a document on the document their counterparty issued.
   *
   * In the Dominican Republic it is optional and has no term: the receiver must acknowledge the
   * e-CF, and states its conformity either with this message or by reporting the purchase in its
   * 606 (Norma General 01-2020, art. 8, párrafo I). It goes to the issuer, with a copy to the DGII
   * (*Formato Aprobación Comercial* v1.0, §1), which takes it only for an e-CF it has accepted
   * (*Informe Técnico e-CF*, §8). An e-CF rejected here is annulled by its issuer with a credit
   * note (same document, §10).
   */
  COUNTERPARTY_VERDICT = 'COUNTERPARTY_VERDICT',
  /**
   * Authorised numbers that will never be used. Without this declaration the authority sees an
   * unexplained gap in the taxpayer's sequence, which is what an audit looks for.
   */
  NUMBER_RANGE_VOID = 'NUMBER_RANGE_VOID',
}

/**
 * What the receiver answered, in the product's own terms.
 *
 * The column held the DGII's codes (`1` accepted, `2` rejected) for every market. Each authority
 * numbers them differently and the market writes its own code when the event is built.
 */
export enum CounterpartyVerdict {
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
}

/** The states of a declaration the authority has taken: transmitted and not refused. */
export const TAKEN_BY_THE_AUTHORITY: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.SENT,
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
];

@NotAudited("the fiscal document's event log: append-only")
@Entity({ name: 'fiscal_document_events' })
@Index('IDX_fiscal_document_events_org_kind', ['organizationId', 'kind'])
// A tenant answers a given counterparty document once. Partial, because a void carries no document
// number and two voids of different ranges are perfectly legitimate.
@Index('UQ_fiscal_document_events_verdict', ['organizationId', 'counterpartyTaxId', 'documentNumber'], {
  unique: true,
  where: `"kind" = 'COUNTERPARTY_VERDICT'`,
})
// What the authority has yet to take after an outage — the voids whose numbers are closed here and
// the answers to a received document: what the reconciler sends again (R-18, QA-16).
@Index('IDX_fiscal_document_events_undeclared', ['organizationId'], {
  where: `"status" IN ('PENDING', 'CONTINGENCY') AND ("stretch_closed_at" IS NOT NULL OR "received_document_id" IS NOT NULL)`,
})
@Index('IDX_fiscal_document_events_received_document', ['receivedDocumentId'], { where: `"received_document_id" IS NOT NULL` })
export class FiscalDocumentEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  /** ISO 3166-1 alpha-2 of the market whose authority this event is for. */
  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  /** The regime's own name, as the authority calls it: `DGII e-CF`, `NFe 4.0`… */
  @Column({ type: 'varchar', length: 32 })
  regime: string;

  @Column({ type: 'enum', enum: FiscalDocumentEventKind })
  kind: FiscalDocumentEventKind;

  /** Who gave the verdict or closed the numbers; null where it was never recorded. */
  @Column({
    name: 'declared_by',
    type: 'uuid',
    nullable: true,
    comment: 'Who gave the verdict or closed the numbers; null where it was never recorded.',
  })
  declaredBy?: string | null;

  // ── A counterparty's verdict ───────────────────────────────────────────────

  /**
   * The received document the verdict answers: where its issuer, number, date and total are read
   * from. Null for a void, and for a verdict from before it was given on a received document.
   */
  @Column({
    name: 'received_document_id',
    type: 'uuid',
    nullable: true,
    comment:
      'The received document a verdict answers; null for a void, and for a verdict from before it was given on a received document.',
  })
  receivedDocumentId?: string | null;

  @ManyToOne(() => ReceivedFiscalDocument, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'received_document_id', foreignKeyConstraintName: 'FK_fiscal_document_events_received_document' })
  receivedDocument?: ReceivedFiscalDocument | null;

  /** The identifier of the party that issued the document being answered, digits only. */
  @Column({ name: 'counterparty_tax_id', type: 'varchar', length: 32, nullable: true })
  counterpartyTaxId?: string | null;

  /** The number on the document being answered, as its authority assigned it. */
  @Column({ name: 'document_number', type: 'varchar', length: 64, nullable: true })
  documentNumber?: string | null;

  /** Issue date of the answered document, as the issuer stated it (`YYYY-MM-DD`). */
  @Column({ name: 'document_date', type: 'date', nullable: true })
  documentDate?: string | null;

  /** Total of the answered document. It must match the issuer's to the cent. */
  @Column({ name: 'document_total', type: 'numeric', precision: 18, scale: 2, nullable: true })
  documentTotal?: string | null;

  @Column({ name: 'verdict', type: 'enum', enum: CounterpartyVerdict, nullable: true })
  verdict?: CounterpartyVerdict | null;

  /** Why the document was rejected. Mandatory when the verdict is a rejection. */
  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason?: string | null;

  // ── Numbers that will never be used ────────────────────────────────────────

  /**
   * The document type whose numbers are being voided, as the market's catalogue names it.
   *
   * A `varchar` rather than a PostgreSQL enum, for the same reason as
   * `fiscal_document_ranges.document_type`: the schema should not have to change for a market to
   * exist. See that column for the full account.
   */
  @Column({ name: 'document_type', type: 'varchar', length: 8, nullable: true })
  documentType?: string | null;

  @Column({ name: 'sequence_from', type: 'bigint', nullable: true })
  sequenceFrom?: string | null;

  @Column({ name: 'sequence_to', type: 'bigint', nullable: true })
  sequenceTo?: string | null;

  /**
   * When the stretch was closed here, in the short transaction that recorded this declaration and
   * before the authority was told (R-18). From then on its numbers are never drawn, whatever the
   * authority answers or however long it takes to: the declaration is retried until it is taken.
   * Null for a verdict, and for a void from before the closure came first.
   */
  @Column({
    name: 'stretch_closed_at',
    type: 'timestamptz',
    nullable: true,
    comment: 'When the stretch was closed here, before the authority was told; null for a verdict and for a void from before closing came first.',
  })
  stretchClosedAt?: Date | null;

  // ── Transmission ───────────────────────────────────────────────────────────

  /** The sealed declaration as sent: the evidence of what was declared. */
  @Column({ name: 'payload', type: 'text', nullable: true })
  payload?: string | null;

  /** The authority's handle for it: trackId, protocolo, número de autorización. */
  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId?: string | null;

  /**
   * The same lifecycle as a document's own submission, and the same values, under this table's own
   * PostgreSQL type: TypeORM models one enum type per column, and two entities sharing one type
   * read as schema drift on every build.
   */
  @Column({ type: 'enum', enum: FiscalSubmissionStatus, default: FiscalSubmissionStatus.PENDING })
  status: FiscalSubmissionStatus;

  @Column({ name: 'response', type: 'jsonb', nullable: true })
  response?: unknown;

  /** Every message the authority sent, verbatim; never this application's own (QA-25). */
  @Column({ name: 'messages', type: 'jsonb', nullable: true })
  messages?: string[] | null;

  /**
   * This application's notice on the declaration — the authority could not be reached, a step of
   * its own failed — one per cause, counted when repeated, cleared by an answer (QA-25).
   */
  @Column({
    name: 'notice',
    type: 'jsonb',
    nullable: true,
    comment: "This application's notice on the declaration, one per cause (key, params, since, at, occurrences); never the authority's words.",
  })
  notice?: StoredFiscalNotice | null;

  /** Transmissions opened: a step that failed before one was opened is not an attempt. */
  @Column({ name: 'attempts', type: 'int', default: 0 })
  attempts: number;

  /**
   * Until when a transmission of this declaration is in progress (R-18): no second one starts
   * before it lapses, whoever asks — the person again, or the reconciler. Null when none is.
   */
  @Column({
    name: 'in_flight_until',
    type: 'timestamptz',
    nullable: true,
    comment: 'Until when a transmission of this declaration is in progress; no second one starts before it lapses.',
  })
  inFlightUntil?: Date | null;

  /**
   * When it last left for the authority; null while no transmission can have reached it. With no
   * answer recorded, the authority may hold it: a verdict is not changed then.
   */
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt?: Date | null;

  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true })
  respondedAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @VersionColumn({ default: 1 })
  version: number;
}
