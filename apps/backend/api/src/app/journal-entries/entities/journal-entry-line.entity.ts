
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  OneToMany,
  Index,
  Check,
} from 'typeorm';
import type { JournalEntry } from './journal-entry.entity';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { JournalEntryLineValuation } from './journal-entry-line-valuation.entity';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import type { NarrativeRef } from '@virtex/shared/types';

@Index('IDX_journal_entry_lines_entry', ['journalEntryId'])
/**
 * A line carries an amount, and on one side only.
 *
 * Declared here as well as in the migration so the schema-drift check can see it: a constraint
 * TypeORM does not know about is one it proposes to drop on the next generated migration.
 */
@Check(
  'CHK_journal_entry_lines_sign',
  '"debit" >= 0 AND "credit" >= 0 AND NOT ("debit" > 0 AND "credit" > 0) AND ("debit" > 0 OR "credit" > 0)',
)
@Check(
  'CHK_journal_entry_lines_foreign_sign',
  'COALESCE("foreign_currency_debit", 0) >= 0 AND COALESCE("foreign_currency_credit", 0) >= 0 ' +
    'AND NOT (COALESCE("foreign_currency_debit", 0) > 0 AND COALESCE("foreign_currency_credit", 0) > 0)',
)
@Check(
  'CHK_journal_entry_lines_description_narrative',
  `("description_key" IS NULL AND "description_params" IS NULL) OR ("description_key" IS NOT NULL AND "description_params" IS NOT NULL AND "description_key" ~ '^[a-z0-9][a-z0-9_]*(\\.[a-z0-9_]+)+$' AND jsonb_typeof("description_params") = 'object')`,
)
@Check('CHK_journal_entry_lines_one_party', '"customer_id" IS NULL OR "supplier_id" IS NULL')
@Entity({ name: 'journal_entry_lines' })
@Index('IDX_journal_entry_lines_account', ['accountId'])
@Index('IDX_journal_entry_lines_customer', ['customerId'], { where: '"customer_id" IS NOT NULL' })
@Index('IDX_journal_entry_lines_supplier', ['supplierId'], { where: '"supplier_id" IS NOT NULL' })
export class JournalEntryLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * `nullable: false`, and indexed.
   *
   * The column was nullable and carried no index. Both mattered: every balance, every report and
   * every ledger card joins a line to its entry to read the entry's status, its date and its
   * tenant, and without an index that join is a sequential scan of every line in the database. And
   * a nullable foreign key means an orphan line is storable — a line belonging to no entry, which
   * no status filter can exclude because it has no status to filter on, sitting in the account's
   * balance forever.
   */
  @ManyToOne('JournalEntry', { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'journal_entry_id' })
  journalEntry: JournalEntry;

  @Column({ name: 'journal_entry_id', type: 'uuid' })
  journalEntryId: string;

  /** Its place in the entry, from 1: the order it was written in, and the order it is read in. */
  @Column({ name: 'line_number', type: 'int', default: 0 })
  lineNumber: number;

  /**
   * Whom the line concerns, on a receivable, a payable or an advance (C-08): what lets the ledger's
   * control account be broken down by customer or supplier without going through the documents.
   */
  @ManyToOne('Customer', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'FK_journal_entry_lines_customer' })
  customer?: unknown;

  @Column({ name: 'customer_id', type: 'uuid', nullable: true })
  customerId?: string | null;

  @ManyToOne('Supplier', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'supplier_id', foreignKeyConstraintName: 'FK_journal_entry_lines_supplier' })
  supplier?: unknown;

  @Column({ name: 'supplier_id', type: 'uuid', nullable: true })
  supplierId?: string | null;

  /**
   * Not eager.
   *
   * `JournalEntry.lines` is eager, so reading one entry loaded every line, and every line loaded a
   * full account — which in turn loaded that account's segments, also eager. Reading a hundred
   * entries fetched several thousand rows to render figures that come from the line itself. The
   * two readers that genuinely need the account (`ReportsService`, the general ledger) join it
   * explicitly.
   */
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Account, { nullable: false, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'account_id' })
  account: Account;

  @Column({ name: 'account_id' })
  accountId: string;


  @Column('decimal', { precision: 18, scale: 2, default: 0.00, comment: 'Amount in base currency for the primary ledger', transformer: numericTransformerNotNull })
  debit: number;

  @Column('decimal', { precision: 18, scale: 2, default: 0.00, comment: 'Amount in base currency for the primary ledger', transformer: numericTransformerNotNull })
  credit: number;
  

  @Column('decimal', { precision: 18, scale: 2, nullable: true, name: 'foreign_currency_debit', transformer: numericTransformer })
  foreignCurrencyDebit?: number;

  @Column('decimal', { precision: 18, scale: 2, nullable: true, name: 'foreign_currency_credit', transformer: numericTransformer })
  foreignCurrencyCredit?: number;

  @Column({ length: 3, nullable: true, name: 'currency_code' })
  currencyCode?: string;

  @Column('decimal', { precision: 18, scale: 6, nullable: true, name: 'exchange_rate', transformer: numericTransformer })
  exchangeRate?: number;

  @Column({ type: 'text', nullable: true })
  description?: string;

  /** The message the system wrote the line's `description` from, and its values — see the entry's. */
  @Column({ name: 'description_key', type: 'varchar', length: 160, nullable: true })
  descriptionKey?: string | null;

  @Column({ name: 'description_params', type: 'jsonb', nullable: true })
  descriptionParams?: NarrativeRef['params'] | null;
  
  /**
   * When the amount originated, where that is not the entry's date (FIN-AC-04): the restatement for
   * inflation restates it from this month. A depreciation charge originates when its asset was
   * acquired (IAS 29.15: cost and accumulated depreciation are restated from the acquisition), an
   * opening balance when it was incurred. Null: the entry's date.
   */
  @Column({ name: 'origin_date', type: 'date', nullable: true })
  originDate: string | null;

  @Column({ type: 'jsonb', nullable: true, name: 'dimensions' })
  dimensions?: Record<string, string>;


  @OneToMany(() => JournalEntryLineValuation, valuation => valuation.journalEntryLine, { cascade: true, eager: true })
  valuations: JournalEntryLineValuation[];


  @Column({ name: 'is_reconciled', default: false, comment: 'Indicates if the line has been reconciled against a bank statement.' })
  isReconciled: boolean;

  /**
   * When it was cleared, and against what.
   *
   * `isReconciled` alone was a boolean nothing could explain: it said a line had been reconciled at
   * some point, by nobody, against nothing, and no operation ever cleared it again. The match id is
   * the audit trail — and the thing that lets a match be undone without leaving the flag stranded.
   */
  @Column({ name: 'reconciled_at', type: 'timestamptz', nullable: true })
  reconciledAt: Date | null;
}