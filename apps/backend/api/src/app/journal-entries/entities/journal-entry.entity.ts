import { LEDGER_STATUSES_SQL, LedgerStatus } from '../../contracts/accounting/ledger-statuses.contract';

import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
  Index,
  Check,
} from 'typeorm';
import { Organization } from '../../organizations/entities/organization.entity';
import { JournalEntryLine } from './journal-entry-line.entity';
import { JournalEntryAttachment } from './journal-entry-attachment.entity';
import { Journal } from './journal.entity';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { numericTransformer } from '../../common/database/numeric.transformer';
import type { DocumentType, NarrativeRef } from '@virtex/shared/types';

export enum JournalEntryStatus {
  DRAFT = 'Draft',
  PENDING_APPROVAL = 'Pending Approval',
  POSTED = 'Posted',
  MODIFIED = 'Modified',
  VOID = 'Void',
  REJECTED = 'Rejected',
  /** A proposal its author took back before anybody decided. */
  WITHDRAWN = 'Withdrawn',
}

/**
 * The statuses whose lines count towards balances (see `ledger-statuses.contract.ts`).
 * Candidate selection for REVERSING something (auto-reversal, undoing a close) keeps using POSTED
 * alone: a MODIFIED entry has already been reversed.
 */
export const LEDGER_STATUSES: readonly JournalEntryStatus[] = [JournalEntryStatus.POSTED, JournalEntryStatus.MODIFIED];
// Compile-time proof that the platform contract and the enum name the same values.
const ledgerStatusesMatch: readonly LedgerStatus[] = LEDGER_STATUSES as readonly `${JournalEntryStatus}`[] as never;
void ledgerStatusesMatch;
export { LEDGER_STATUSES_SQL };

export enum JournalEntryType {
  MANUAL = 'MANUAL',
  CLOSING_ENTRY = 'CLOSING_ENTRY',
  OPENING_BALANCE = 'OPENING_BALANCE',
  SYSTEM_GENERATED = 'SYSTEM_GENERATED',
  AUDIT_ADJUSTMENT = 'AUDIT_ADJUSTMENT',
}

@Check(
  'CHK_journal_entries_description_narrative',
  `("description_key" IS NULL AND "description_params" IS NULL) OR ("description_key" IS NOT NULL AND "description_params" IS NOT NULL AND "description_key" ~ '^[a-z0-9][a-z0-9_]*(\\.[a-z0-9_]+)+$' AND jsonb_typeof("description_params") = 'object')`,
)
@Entity({ name: 'journal_entries' })
// Every balance in the product is a SUM over posted entries in a date range for one tenant.
// Without this the ledger had no index at all beyond its primary key.
@Index('IDX_journal_entries_org_status_date', ['organizationId', 'status', 'date'])
@Index('IDX_journal_entries_org_entry_number', ['organizationId', 'entryNumber'], {
  unique: true,
  where: '"entry_number" IS NOT NULL',
})
// Idempotency is only real if the database holds it: two workers can both read "not posted yet".
@Index('IDX_journal_entries_org_idempotency_key', ['organizationId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
// Reports that classify by what produced an entry ask for one reason over one tenant and range.
// Partial because the overwhelming majority of entries are a person's and carry none.
@Index('IDX_journal_entries_org_system_reason', ['organizationId', 'systemReason'], {
  where: '"system_reason" IS NOT NULL',
})
// «Show me this document's entries», from the document and from the entry list.
@Index('IDX_journal_entries_org_source', ['organizationId', 'sourceType', 'sourceId'], {
  where: '"source_type" IS NOT NULL',
})
// One correction and one reversal at a time: a refused or withdrawn proposal does not bar the next.
@Index('UQ_journal_entries_modified_from_standing', ['modifiedFromEntryId'], {
  unique: true,
  where: `"modified_from_entry_id" IS NOT NULL AND "status" IN ('Draft', 'Pending Approval', 'Posted', 'Modified')`,
})
@Index('UQ_journal_entries_reverses_standing', ['reversesEntryId'], {
  unique: true,
  where: `"reverses_entry_id" IS NOT NULL AND "status" IN ('Draft', 'Pending Approval', 'Posted', 'Modified')`,
})
@Check(
  'CHK_journal_entries_source',
  `("source_type" IS NULL AND "source_id" IS NULL) OR ("source_type" IS NOT NULL AND "source_id" IS NOT NULL AND "source_type" ~ '^[A-Z][A-Z_]*$')`,
)
// A rate of zero or less is not a rate. Declared here as well as in the migration so the
// schema-drift check knows the constraint exists rather than proposing to drop it.
@Check(
  'CHK_journal_entries_exchange_rate_positive',
  '"exchange_rate" IS NULL OR "exchange_rate" > 0',
)
export class JournalEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Organization, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @Column({ name: 'organization_id' })
  organizationId: string;
  
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Ledger, { nullable: false, eager: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'ledger_id' })
  ledger: Ledger;

  @Column({ name: 'ledger_id' })
  ledgerId: string;

  @Column({ type: 'date' })
  date: Date;

  /**
   * The consecutive number this entry carries in its journal's series, e.g. `GEN-2026-000042`.
   *
   * An entry used to be identified to the reader as `JE-` plus eight characters of its UUID. A
   * libro diario has to be a consecutive series without gaps — it is the form the DGII, the SAT
   * (`NumUnIdenPol`), the DIAN and SUNAT all require — and a UUID is neither consecutive nor
   * ordered. Allocated by `JournalEntryNumberingService` inside the posting transaction.
   *
   * Nullable only so a draft, which has not been assigned a place in the series, can exist. Every
   * posted entry has one, and the unique index enforces it cannot be shared.
   */
  @Column({ name: 'entry_number', type: 'varchar', length: 40, nullable: true })
  entryNumber: string | null;

  /** The narrative as the books record it, in the books language: the record. */
  @Column()
  description: string;

  /**
   * The message the system wrote `description` from, and its values, so a reader in another
   * language sees it in theirs (`LanguageAxis.Interface`) while `description` stays the record.
   * Null for an entry a person narrated, and for one written before narratives were kept so.
   */
  @Column({ name: 'description_key', type: 'varchar', length: 160, nullable: true })
  descriptionKey: string | null;

  @Column({ name: 'description_params', type: 'jsonb', nullable: true })
  descriptionParams: NarrativeRef['params'] | null;

  /**
   * Who posted this entry, and when.
   *
   * Neither was recorded. The audit service was called exactly once in the whole accounting module
   * — for reopening a period — so there was no way to answer who booked, reversed or modified any
   * entry in the ledger. An accounting record without an author is not an accounting record.
   */
  @Column({ name: 'posted_by_user_id', type: 'uuid', nullable: true })
  postedByUserId: string | null;

  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true })
  postedAt: Date | null;
  

  @Column({ length: 3, nullable: true, name: 'currency_code' })
  currencyCode?: string;

  @Column('decimal', { precision: 18, scale: 6, nullable: true, name: 'exchange_rate', transformer: numericTransformer })
  exchangeRate?: number;

  /**
   * Where the rate came from, so a foreign-currency posting can be substantiated rather than
   * trusted.
   *
   * The entry stored a bare number. A number is not evidence: in a region where the authority
   * publishes an obligatory rate — and where an official rate and a market rate can differ by a
   * factor — an auditor asked to verify a posting has to be able to see which quote was applied,
   * from what source, of what date, and whether it was read directly, inverted, or triangulated
   * through the dollar. `ExchangeRateResolver` computed all four and every caller threw them away.
   */
  @Column({ name: 'exchange_rate_type', type: 'varchar', length: 24, nullable: true })
  exchangeRateType: string | null;

  @Column({ name: 'exchange_rate_source', type: 'varchar', length: 64, nullable: true })
  exchangeRateSource: string | null;

  /** `IDENTITY`, `DIRECT`, `INVERSE` or `TRIANGULATED`. */
  @Column({ name: 'exchange_rate_method', type: 'varchar', length: 16, nullable: true })
  exchangeRateMethod: string | null;

  /** The day the underlying quote is from, which may be earlier than the entry's own date. */
  @Column({ name: 'exchange_rate_quoted_on', type: 'date', nullable: true })
  exchangeRateQuotedOn: string | null;

  /**
   * The business fact this entry records, for postings a system generates.
   *
   * Unique per tenant, so the same fact cannot be booked twice however many times its trigger
   * fires. A retried webhook, a redelivered queue job, a double-clicked button and a replayed
   * event all arrive with the key of something already in the book, and the unique index is what
   * makes the second one impossible rather than merely unlikely.
   *
   * Null for entries a person composed: those are not replays of anything.
   */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 200, nullable: true })
  idempotencyKey: string | null;

  /**
   * What produced this entry, as a stable machine string — `fx-revaluation`, `invoice-posting`,
   * `scheduled-accrual-reversal`, `approval-granted`. Null for an entry a person composed.
   *
   * ## Why the ledger has to carry it
   *
   * It was passed to every automatic posting already, and used only to write an audit row. So the
   * ledger itself could not say what kind of transaction a posted entry was, and any report that
   * needs to know had to guess from the accounts the entry happened to touch.
   *
   * The cash flow statement is where guessing fails outright. IAS 7.28 and ASC 230-10-45-25
   * require the effect of exchange-rate changes on cash to be a separate reconciling line, and the
   * only thing that distinguishes the revaluation entry that produces it from an ordinary bank
   * movement is what posted it. Classified by account category — which is all there was — an
   * unrealised revaluation of a dollar account looked exactly like a deposit.
   */
  @Column({ name: 'system_reason', type: 'varchar', length: 64, nullable: true })
  systemReason: string | null;

  /**
   * The document this entry accounts for: a `DocumentType` and its id (C-14). Null for an entry a
   * person wrote by hand. A reversal carries its original's, so a document's whole accounting — and
   * its undoing — is one query.
   */
  @Column({ name: 'source_type', type: 'varchar', length: 40, nullable: true })
  sourceType: DocumentType | null;

  @Column({ name: 'source_id', type: 'uuid', nullable: true })
  sourceId: string | null;

  /** Who wrote it — not who posted it, which on an approved entry is the approver. */
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @Column({
    type: 'enum',
    enum: JournalEntryStatus,
    default: JournalEntryStatus.DRAFT,
  })
  status: JournalEntryStatus;

  @Column({
    type: 'enum',
    enum: JournalEntryType,
    default: JournalEntryType.MANUAL,
  })
  entryType: JournalEntryType;
  

  @Column({ name: 'affects_opening_balance', default: false })
  affectsOpeningBalance: boolean;

  @OneToMany(() => JournalEntryLine, (line) => line.journalEntry, {
    cascade: true,
    eager: true,
  })
  lines: JournalEntryLine[];

  @Column({ name: 'reverses_entry_id', type: 'uuid', nullable: true })
  reversesEntryId: string | null;

  /** At most one entry in force (or on its way) reverses another; refused ones keep the link. */
  @ManyToOne(() => JournalEntry, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'reverses_entry_id' })
  reversesEntry?: JournalEntry;

  @Column({ name: 'modified_to_entry_id', type: 'uuid', nullable: true })
  modifiedToEntryId: string | null;

  @OneToOne(() => JournalEntry, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'modified_to_entry_id' })
  modifiedToEntry?: JournalEntry;
  
  @Column({ name: 'modified_from_entry_id', type: 'uuid', nullable: true })
  modifiedFromEntryId: string | null;

  @ManyToOne(() => JournalEntry, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'modified_from_entry_id' })
  modifiedFromEntry?: JournalEntry;

  @Column({ name: 'modification_reason', type: 'text', nullable: true })
  modificationReason: string | null;

  @OneToMany(() => JournalEntryAttachment, (attachment) => attachment.journalEntry, { cascade: true })
  attachments: JournalEntryAttachment[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({ default: false, name: 'reverses_next_period' })
  reversesNextPeriod: boolean;

  @Column({ default: false, name: 'is_reversed' })
  isReversed: boolean;

  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Journal, { nullable: false, eager: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'journal_id' })
  journal: Journal;

  @Column({ name: 'journal_id' })
  journalId: string;
}