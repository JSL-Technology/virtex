import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Invoice } from '../../invoices/entities/invoice.entity';
import { FiscalContingency } from './fiscal-contingency.entity';

/**
 * Where one electronic document stands with its authority, in every market that has one — the
 * Dominican e-CF included, which kept its own table (`ecf_submissions`) until the regime became an
 * adapter like the others (docs/ARQUITECTURA_MERCADOS.md, fase 3).
 *
 *  - `PENDING`: committed with the invoice, not yet attempted.
 *  - `NOT_CONFIGURED`: built and sealed where possible, not sent — the tenant has no certificate
 *    or transmission configured, or this environment has fiscal-authority calls disabled. Fixed
 *    in settings, then retried; never confused with a rejection.
 *  - `SENT`: the authority received it and has not answered yet (or the exchange's outcome is
 *    unknown): the reconciler asks again. Never resent blindly — that is how one sale ends with two
 *    fiscal documents.
 *  - `CONTINGENCY`: issued while the authority could not be reached. The sale happened and the
 *    number is spent, so the document is owed and retried with a growing interval; an outage that
 *    outlives a day becomes an `ERROR` the tenant sees (and is still retried), well inside the
 *    72 hours Decreto 587-24 art. 40 gives to transmit it. `contingencySince` keeps the fact.
 *  - `ACCEPTED` / `ACCEPTED_WITH_OBSERVATIONS` / `REJECTED`: the authority's verdict, with its
 *    messages verbatim. The middle one is its own verdict where the authority has one («Aceptado
 *    Condicional»): the document stands and the observations are the taxpayer's to read.
 *  - `ERROR`: the step on our side failed (build, seal), or the document is one the tenant has to
 *    correct. A failure is retried with backoff; a document its regime refuses to build
 *    (`refusal`) is not — no retry changes its data — and waits for a person at once (QA-05).
 *  - `WITHDRAWN`: a document the authority never received — refused before it was sent, or held
 *    back for a person before anything left — that was annulled without being sent (QA-05): the
 *    sale is undone and its number, never received by the authority, goes back to its range for the
 *    next document. Final: nothing claims it again.
 *  - `UNKNOWN`: a transmission may have reached the authority and nobody knows its fate — a send
 *    that timed out after the request left, a reset connection, a worker that died between the POST
 *    and writing the answer down, an answer of «duplicate» (audit 2026-12-13, H-02). It is never
 *    sent again blind: the next attempt first asks the authority what it holds for the number, and
 *    where the authority offers nothing to ask (DGII certification), it waits for a person — who can
 *    record the handle found at the authority's portal, or authorize a resend explicitly.
 *
 * What is NOT a status: whether a person must look at the document (`reviewRequiredAt`, orthogonal
 * to the status), and whether a request is in flight right now (an open row of
 * `fiscal_submission_attempts`). Every change of status, handle or review mark is written to
 * `fiscal_submission_transitions` by a trigger, with the actor and reason it was made under.
 */
export enum FiscalSubmissionStatus {
  PENDING = 'PENDING',
  NOT_CONFIGURED = 'NOT_CONFIGURED',
  SENT = 'SENT',
  CONTINGENCY = 'CONTINGENCY',
  ACCEPTED = 'ACCEPTED',
  ACCEPTED_WITH_OBSERVATIONS = 'ACCEPTED_WITH_OBSERVATIONS',
  REJECTED = 'REJECTED',
  ERROR = 'ERROR',
  UNKNOWN = 'UNKNOWN',
  WITHDRAWN = 'WITHDRAWN',
}

/** One reason a regime's rules or schema refuse a document, by the regime's own field name. */
export interface FiscalRefusalIssue {
  field: string;
  messageKey: string;
  params?: Record<string, unknown>;
}

/**
 * Why the regime refused to build the document, as it last did (QA-05): keys and data, worded in
 * the reader's language by whoever shows it, never prose stored in whoever's language ran the job.
 */
export interface FiscalRefusal {
  issues: FiscalRefusalIssue[];
  /** When the regime last refused it, ISO 8601. */
  at: string;
}

/**
 * Something this application — not the authority — has to say about where a document stands (QA-25):
 * the authority could not be reached, the exchange is suspended, the verdict is overdue, a note
 * waits for the document it modifies. A catalogue key and its data, worded in the reader's language
 * by whoever shows it; never prose stored in the language of whoever ran the job.
 */
export interface FiscalNotice {
  messageKey: string;
  params?: Record<string, unknown>;
}

/**
 * The notice a submission carries: one per cause. The same cause raised again does not add a line:
 * it counts (`occurrences`) and moves `at`, keeping `since` — «seven attempts since 10:02» is one
 * fact, not seven. A different cause replaces it, and a step that ends with no cause clears it.
 */
export interface StoredFiscalNotice extends FiscalNotice {
  /** When this cause was first raised, ISO 8601. */
  since: string;
  /** When it was last raised, ISO 8601. */
  at: string;
  /** How many steps in a row raised it. */
  occurrences: number;
}

/** The notice after a step that raised `next` (or none), given the one the document carried. */
export function noticeAfter(previous: StoredFiscalNotice | null | undefined, next: FiscalNotice | null | undefined, now = new Date()): StoredFiscalNotice | null {
  if (!next) return null;
  const at = now.toISOString();
  const params = { ...(next.params ?? {}) };
  if (previous && previous.messageKey === next.messageKey) {
    return { messageKey: next.messageKey, params, since: previous.since, at, occurrences: (previous.occurrences ?? 1) + 1 };
  }
  return { messageKey: next.messageKey, params, since: at, at, occurrences: 1 };
}

/**
 * Whether the authority has the document: it answered on it, or holds it and has yet to. What a
 * document issued in contingency stops saying about itself once true (Decreto 587-24, art. 40.1).
 */
export function receivedByAuthority(status: FiscalSubmissionStatus): boolean {
  return (
    status === FiscalSubmissionStatus.ACCEPTED ||
    status === FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS ||
    status === FiscalSubmissionStatus.REJECTED ||
    status === FiscalSubmissionStatus.SENT
  );
}

@Entity({ name: 'fiscal_submissions' })
@Index('UQ_fiscal_submissions_invoice', ['invoiceId'], { unique: true })
@Index('UQ_fiscal_submissions_pos_sale', ['posSaleId'], { unique: true })
@Index('UQ_fiscal_submissions_pos_sale_return', ['posSaleReturnId'], { unique: true })
@Index('UQ_fiscal_submissions_vendor_bill', ['vendorBillId'], { unique: true })
@Check('CHK_fiscal_submissions_one_document', `num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id", "vendor_bill_id") = 1`)
@Index('IDX_fiscal_submissions_due', ['organizationId', 'status', 'nextAttemptAt'])
@Index('IDX_fiscal_submissions_contingency', ['organizationId', 'contingencySince'], { where: '"contingency_since" IS NOT NULL' })
// What is owed from an outage, in the order it was issued (R-09): small, as `owedFromOutageSql` reads it.
@Index('IDX_fiscal_submissions_owed_from_outage', ['organizationId', 'countryCode', 'createdAt', 'id'], {
  where: `"contingency_since" IS NOT NULL AND "review_required_at" IS NULL AND ("status" = 'CONTINGENCY' OR ("status" = 'ERROR' AND "last_error" IS NULL))`,
})
@Check('CHK_fiscal_submissions_attempts', `"attempts" >= 0`)
@Check('CHK_fiscal_submissions_attempts_before', `"attempts_before" >= 0 AND "attempts_before" <= "attempts"`)
@Check('CHK_fiscal_submissions_status_polls', `"status_polls" >= 0`)
@Check(
  'CHK_fiscal_submissions_environment',
  `"environment" IS NULL OR "environment" IN ('TEST', 'CERTIFICATION', 'PRODUCTION')`,
)
@Check('CHK_fiscal_submissions_sealed', `("sealed_at" IS NULL) = ("payload" IS NULL)`)
@Check('CHK_fiscal_submissions_payload_digest', `("payload" IS NULL) = ("payload_sha256" IS NULL)`)
@Check(
  'CHK_fiscal_submissions_retransmission_authorization',
  `("retransmission_authorized_at" IS NULL) = ("retransmission_authorized_by" IS NULL) AND ("retransmission_authorized_at" IS NULL) = ("retransmission_authorization_reason" IS NULL)`,
)
@Index('IDX_fiscal_submissions_unknown', ['organizationId', 'outcomeUnknownSince'], { where: `"status" = 'UNKNOWN'` })
@Index('IDX_fiscal_submissions_review', ['organizationId', 'reviewRequiredAt'], { where: '"review_required_at" IS NOT NULL' })
@Check('CHK_fiscal_submissions_refusal', `"refusal" IS NULL OR jsonb_typeof("refusal" -> 'issues') = 'array'`)
@Check('CHK_fiscal_submissions_message_codes', `jsonb_typeof("message_codes") = 'object'`)
@Check('CHK_fiscal_submissions_notice', `"notice" IS NULL OR jsonb_typeof("notice" -> 'messageKey') = 'string'`)
@Check(
  'CHK_fiscal_submissions_replacement',
  `("replaces_fiscal_number" IS NULL AND "replaces_issued_on" IS NULL AND "contingency_id" IS NULL) OR ("replaces_fiscal_number" IS NOT NULL AND "replaces_issued_on" IS NOT NULL AND "contingency_id" IS NOT NULL)`,
)
@Index('UQ_fiscal_submissions_replaces', ['organizationId', 'replacesFiscalNumber'], {
  unique: true,
  where: '"replaces_fiscal_number" IS NOT NULL',
})
@Index('IDX_fiscal_submissions_contingency_id', ['contingencyId'], { where: '"contingency_id" IS NOT NULL' })
// What the sweep to the buyer's receptor has yet to look at: small, whatever the history's size.
@Index('IDX_fiscal_submissions_counterparty_unswept', ['organizationId', 'countryCode'], {
  where: `"counterparty_swept_at" IS NULL AND "status" IN ('ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS')`,
})
export class FiscalSubmission {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // By name: the entity is the organizations module's (verify:boundaries).
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fiscal_submissions_organization' })
  organization?: unknown;

  /** The invoice this submission transmits; null when it is a till sale's (`posSaleId`). */
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  invoiceId: string | null;

  /** RESTRICT: a fiscal document's transmission record outlives nothing it describes. */
  @ManyToOne(() => Invoice, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'invoice_id', foreignKeyConstraintName: 'FK_fiscal_submissions_invoice' })
  invoice?: Invoice;

  /**
   * The till sale this submission transmits (audit 2026-12-10, C-06); null for an invoice's. A sale
   * is not copied into an invoice: that would post it and report it in the 607 twice.
   */
  @Column({ name: 'pos_sale_id', type: 'uuid', nullable: true })
  posSaleId: string | null;

  // By name: the entity is the POS's.
  @ManyToOne('PosSale', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'pos_sale_id', foreignKeyConstraintName: 'FK_fiscal_submissions_pos_sale' })
  posSale?: unknown;

  /** The return of a till sale this submission transmits: its credit note (E34). */
  @Column({ name: 'pos_sale_return_id', type: 'uuid', nullable: true })
  posSaleReturnId?: string | null;

  @ManyToOne('PosSaleReturn', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'pos_sale_return_id', foreignKeyConstraintName: 'FK_fiscal_submissions_pos_sale_return' })
  posSaleReturn?: unknown;

  /**
   * The purchase whose document the COMPANY issues and this submission transmits (QA-01): a
   * supplier bill backed by an E41, E43 or E47 the buyer issues for it. Read through the
   * `vendor_bill` source of `SelfIssuedPurchaseRegistry`, never copied into an invoice.
   */
  @Column({ name: 'vendor_bill_id', type: 'uuid', nullable: true })
  vendorBillId?: string | null;

  // By name: the entity is Accounts Payable's (verify:boundaries).
  @ManyToOne('VendorBill', { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'vendor_bill_id', foreignKeyConstraintName: 'FK_fiscal_submissions_vendor_bill' })
  vendorBill?: unknown;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  /** The regime's own name: `CFDI 4.0`, `DIAN UBL 2.1`, `NFe 4.0`… */
  @Column({ type: 'varchar', length: 32 })
  regime: string;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 64, nullable: true })
  fiscalNumber?: string | null;

  /**
   * The kind of document this is, as its market's catalogue names it: `E31` for a Dominican e-CF of
   * credit, `I` for a CFDI de ingreso, `55` for an NF-e. The same code
   * `fiscal_document_ranges.document_type` is authorised under, recorded as it was drawn rather
   * than parsed back out of the number, whose shape is the market's mask.
   */
  @Column({ name: 'document_type', type: 'varchar', length: 8, nullable: true })
  documentType?: string | null;

  @Column({ type: 'enum', enum: FiscalSubmissionStatus, default: FiscalSubmissionStatus.PENDING })
  status: FiscalSubmissionStatus;

  /** CUFE, clave de acceso, chave de acesso: computed from the document at build time. */
  @Column({ name: 'document_key', type: 'varchar', length: 128, nullable: true })
  documentKey?: string | null;

  /** The authority's handle: UUID (CFDI), trackId, CAE, protocolo. */
  @Column({ name: 'tracking_id', type: 'varchar', length: 128, nullable: true })
  trackingId?: string | null;

  /**
   * Where the authority's portal verifies this document, as printed on it: the QR of the Dominican
   * representación impresa, the NFC-e QR, the SRI's lookup by clave de acceso. Null where the
   * regime prints no such link.
   */
  @Column({ name: 'verification_url', type: 'text', nullable: true })
  verificationUrl?: string | null;

  /**
   * When the document was signed, as the signed document itself states it, for printing: the
   * Dominican «Fecha de Firma Digital» (`FechaHoraFirma`, `dd-MM-aaaa HH:mm:ss`), which is also the
   * QR's `FechaFirma`. Null until sealed, and in a regime that prints no such time.
   */
  @Column({ name: 'signature_time', type: 'varchar', length: 32, nullable: true })
  signatureTime?: string | null;

  /** The stamp the authority returned, where it returns one to keep (the stamped CFDI, the CAE). */
  @Column({ type: 'text', nullable: true })
  authorization?: string | null;

  /** The sealed document as sent: the evidence of what was declared. */
  @Column({ type: 'text', nullable: true })
  payload?: string | null;

  /**
   * When `payload` was sealed. Written in the same update as the sealed document and cleared with
   * it, so a stored payload is a sealed one by construction (`CHK_fiscal_submissions_sealed`): a
   * retry sends this document again instead of sealing a new one, which would change what the buyer
   * already holds printed (audit 2026-12-13, F-10).
   */
  @Column({ name: 'sealed_at', type: 'timestamptz', nullable: true })
  sealedAt?: Date | null;

  /**
   * SHA-256 of `payload`, hex. Computed by the database (`trg_fiscal_submissions_seal`), never by the
   * application: the same trigger refuses to rewrite a sealed payload in place, so the digest is the
   * fingerprint of the one document that was issued. Checked again before every retransmission.
   */
  @Column({ name: 'payload_sha256', type: 'varchar', length: 64, nullable: true, insert: false, update: false })
  payloadSha256?: string | null;

  /** Since when the document's fate at the authority is unknown (status `UNKNOWN`); kept as history. */
  @Column({ name: 'outcome_unknown_since', type: 'timestamptz', nullable: true })
  outcomeUnknownSince?: Date | null;

  /**
   * A person's explicit decision to send again a document whose fate could not be established, with
   * who and why. Consumed by the next transmission (and recorded on its attempt); the only way an
   * `UNKNOWN` document is resent where the authority offers nothing to ask.
   */
  @Column({ name: 'retransmission_authorized_at', type: 'timestamptz', nullable: true })
  retransmissionAuthorizedAt?: Date | null;

  @Column({ name: 'retransmission_authorized_by', type: 'uuid', nullable: true })
  retransmissionAuthorizedBy?: string | null;

  @Column({ name: 'retransmission_authorization_reason', type: 'text', nullable: true })
  retransmissionAuthorizationReason?: string | null;

  /**
   * What the authority said, verbatim, on its latest answer about the document — and only what it
   * said (QA-25). Replaced by each answer, so a verdict is not read beside the words of an exchange
   * it superseded; kept while an attempt does not reach the authority, which says nothing new. Every
   * exchange's own words stay on its attempt (`fiscal_submission_attempts.messages`).
   */
  @Column({ type: 'jsonb', default: () => `'[]'`, comment: "The authority's own words on its latest answer about the document, verbatim; each exchange's are on its attempt." })
  messages: string[];

  /**
   * The authority's own code beside each of those messages, by the message's text, where its answer
   * carried one; replaced with them. Evidence to show beside the words, never read for a meaning.
   */
  @Column({ name: 'message_codes', type: 'jsonb', default: () => `'{}'`, comment: "The authority's own code beside each of its messages, by the message's text, as its answer carried it; empty where it carried none." })
  messageCodes: Record<string, string>;

  /**
   * What this application has to say about where the document stands, one cause at a time (QA-25);
   * null when nothing does. Never among `messages`: those are the authority's.
   */
  @Column({ type: 'jsonb', nullable: true, comment: 'This application\'s notice on where the document stands, one per cause (key, params, since, at, occurrences); null when there is none.' })
  notice?: StoredFiscalNotice | null;

  /**
   * Why the regime refused to build the document, the last time it did (QA-05); null once it
   * builds. Not among `messages`: those are the authority's words, and the authority never saw it.
   */
  @Column({ type: 'jsonb', nullable: true })
  refusal?: FiscalRefusal | null;

  @Column({ type: 'jsonb', nullable: true })
  response?: unknown;

  /**
   * The authority's `secuenciaUtilizada` on its last answer: whether the number was spent. False
   * on a rejection means the same number may carry the corrected document (audit 2026-12-12, N-02);
   * null where the authority did not say, read as spent.
   */
  @Column({ name: 'sequence_consumed', type: 'boolean', nullable: true })
  sequenceConsumed?: boolean | null;

  /**
   * How many times this submission has been claimed, over its whole life: the number each claim is
   * fenced by and its exchanges are recorded under (`fiscal_submission_attempts.attempt`). It never
   * goes back, not even when a corrected document replaces a rejected one: a number used twice is
   * taken for a stolen claim, and the attempt is thrown away. The retries of the document it carries
   * now are measured with {@link attemptsOfDocument}.
   */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** What `attempts` stood at when the document was last replaced by a corrected one; zero if never. */
  @Column({ name: 'attempts_before', type: 'int', default: 0 })
  attemptsBefore: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt?: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError?: string | null;

  /**
   * When the document first could not be transmitted because the authority (or the issuer's own
   * connection) was unreachable — Decreto 587-24, arts. 40.1 and 43. Kept after it is transmitted:
   * it is what makes its printed representation carry the contingency legend, and what the
   * 72-hour transmission term is measured against.
   */
  @Column({ name: 'contingency_since', type: 'timestamptz', nullable: true })
  contingencySince?: Date | null;

  /**
   * The pre-printed document this electronic one replaces, issued during a declared contingency
   * (Decreto 587-24, art. 41). Set, the submission's own `fiscalNumber` and `documentType` are the
   * replacing e-CF's, not the invoice's: the invoice keeps the paper number its buyer holds, and the
   * replacement goes to the authority only.
   */
  @Column({ name: 'replaces_fiscal_number', type: 'varchar', length: 64, nullable: true })
  replacesFiscalNumber?: string | null;

  /** The date the replaced document was issued on (`FechaNCFModificado`). */
  @Column({ name: 'replaces_issued_on', type: 'date', nullable: true })
  replacesIssuedOn?: string | null;

  @Column({ name: 'contingency_id', type: 'uuid', nullable: true })
  contingencyId?: string | null;

  @ManyToOne(() => FiscalContingency, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'contingency_id', foreignKeyConstraintName: 'FK_fiscal_submissions_contingency' })
  contingency?: FiscalContingency;

  /** The expiry of the range the submission's own number was drawn from, where it is not the invoice's. */
  @Column({ name: 'sequence_expires_on', type: 'date', nullable: true })
  sequenceExpiresOn?: string | null;

  /**
   * The authority environment the document was first transmitted to (audit 2026-12-13, F-01).
   *
   * Fixed at the first attempt and never changed: a document issued while the company was testing
   * is not sent to production because the company switched in between, and one issued in
   * production is not re-sent to a test environment. Null until the first attempt.
   */
  @Column({ name: 'environment', type: 'varchar', length: 16, nullable: true })
  environment?: string | null;

  /**
   * How many times the authority was asked for a verdict it had not given yet (audit 2026-12-13,
   * F-03). The interval between questions grows with it; past the limit the document stops being
   * asked about and waits for a person (`reviewRequiredAt`).
   */
  @Column({ name: 'status_polls', type: 'int', default: 0 })
  statusPolls!: number;

  /**
   * When automatic questions stopped because the authority kept the document «en proceso» too long
   * (*Estándares de Comportamiento*, «Consultas de estado (B2B)»: condición de parada y revisión
   * manual). Cleared when a person asks again.
   */
  @Column({ name: 'review_required_at', type: 'timestamptz', nullable: true })
  reviewRequiredAt?: Date | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt?: Date | null;

  @Column({ name: 'responded_at', type: 'timestamptz', nullable: true })
  respondedAt?: Date | null;

  /**
   * When the sweep to the buyer's receptor looked at this accepted filing — and put it in the
   * delivery outbox, or found it is not a document a buyer receives (audit 2026-12-13, F-04). Each
   * accepted filing is looked at exactly once, however long after its acceptance: the sweep used to
   * read only the last thirty days, so an e-CF accepted while the sweep was not running was never
   * delivered at all.
   */
  @Column({ name: 'counterparty_swept_at', type: 'timestamptz', nullable: true })
  counterpartySweptAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/**
 * The attempts made for the document a submission carries now: a corrected document that replaced a
 * rejected one is a new document, with its own retries and nothing yet delivered.
 */
export function attemptsOfDocument(submission: Pick<FiscalSubmission, 'attempts' | 'attemptsBefore'>): number {
  return Math.max(0, (submission.attempts ?? 0) - (submission.attemptsBefore ?? 0));
}
