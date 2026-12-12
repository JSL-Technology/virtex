
import { NotAudited } from '../../audit/audited.decorator';
import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  Check,
} from 'typeorm';
import type { JournalEntryLine } from './journal-entry-line.entity';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';

@Index('IDX_journal_entry_line_valuations_ledger', ['ledgerId'])
/** A valuation carries an amount on one side only, like the line it values. */
@Check(
  'CHK_journal_entry_line_valuations_sign',
  '"debit" >= 0 AND "credit" >= 0 AND NOT ("debit" > 0 AND "credit" > 0)',
)
@NotAudited('journal entries keep their own purposeful trail')
@Entity({ name: 'journal_entry_line_valuations' })
export class JournalEntryLineValuation {
  @PrimaryColumn({ type: 'uuid', name: 'journal_entry_line_id' })
  journalEntryLineId: string;

  @PrimaryColumn({ type: 'uuid', name: 'ledger_id' })
  ledgerId: string;

  @ManyToOne('JournalEntryLine', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'journal_entry_line_id' })
  journalEntryLine: JournalEntryLine;

  /**
   * Not eager. Every query that reads a valuation filters on `ledgerId` and never touches the
   * ledger row; loading it fetched one extra row per valuation per line of every entry read.
   */
  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Ledger, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'ledger_id' })
  ledger: Ledger;

  @Column('decimal', { precision: 18, scale: 2, comment: 'Debit amount in the context of the specified ledger', transformer: numericTransformerNotNull })
  debit: number;

  @Column('decimal', { precision: 18, scale: 2, comment: 'Credit amount in the context of the specified ledger', transformer: numericTransformerNotNull })
  credit: number;
}