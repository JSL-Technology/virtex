import type { MovedLot } from '../../inventory/contracts/stock-lots.contract';
import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';
import { PosSale } from './pos-sale.entity';
import { PosShift } from './pos-shift.entity';
import type { TenderMethod } from '../pos-sale-fiscal-document';

/** One returned line: which line of the sale, how many, and what is refunded for it. */
export interface PosSaleReturnItem {
  /** The line's position in the sale's `items`: a product rung twice is two lines. */
  lineIndex: number;
  productId: string;
  productName: string;
  /** The unit price the sale charged, before tax. */
  price: number;
  quantity: number;
  /** The rate the sale charged; the refund's own tax is zero on a late return. */
  taxRate: number;
  /**
   * The part of the sale line's discount that goes back with these units (audit 2026-11-07,
   * INV-04): the refund is what the customer paid for them, not their price before it.
   */
  discountAmount?: number;
  /** What is refunded before tax: the units' price, net of their part of the discount. */
  lineSubtotal: number;
  lineTax: number;
  isService?: boolean;
  /** What the returned goods are worth back on the shelf, at the cost the kardex takes them in at. */
  unitCost?: number;
  /** The lots or serial numbers that came back, in stock units, as the kardex recorded them (V4). */
  lots?: MovedLot[];
}

/**
 * A return of a till sale: the goods back, the money back, and the credit note that says so to the
 * authority (DO: Nota de Crédito Electrónica E34 that cites the sale's E32). See the migration
 * `PosSaleReturns1790010000000` for the rules it records.
 */
@Entity({ name: 'pos_sale_returns' })
@Check('CHK_pos_sale_returns_fiscal_attributes', `jsonb_typeof("fiscal_attributes") = 'object'`)
@Index('IDX_pos_sale_returns_sale', ['organizationId', 'posSaleId'])
@Index('IDX_pos_sale_returns_shift', ['organizationId', 'shiftId'])
@Index('IDX_pos_sale_returns_created', ['organizationId', 'createdAt'])
@Index('UQ_pos_sale_returns_org_fiscal_number', ['organizationId', 'fiscalNumber'], { unique: true, where: '"fiscal_number" IS NOT NULL' })
@Index('IDX_pos_sale_returns_fiscal_sequence', ['organizationId', 'fiscalDocumentType', 'fiscalSeries', 'fiscalSequence'], {
  where: '"fiscal_sequence" IS NOT NULL',
})
@Check('CHK_pos_sale_returns_amounts', `"subtotal" >= 0 AND "tax" >= 0 AND "total" > 0 AND "cost_of_return" >= 0 AND "total" = "subtotal" + "tax"`)
@Check('CHK_pos_sale_returns_late_has_no_tax', `NOT "late" OR "tax" = 0`)
@Check('CHK_pos_sale_returns_refund_method', `"refund_method" IN ('cash', 'card', 'transfer', 'other')`)
@Check('CHK_pos_sale_returns_reason', `length(btrim("reason")) >= 3`)
@Check('CHK_pos_sale_returns_items', `jsonb_typeof("items") = 'array' AND jsonb_array_length("items") > 0`)
export class PosSaleReturn {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // By the entity's name: the till does not import the identity module's entities.
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_pos_sale_returns_organization' })
  organization?: unknown;

  @Column({ name: 'pos_sale_id', type: 'uuid' })
  posSaleId: string;

  @ManyToOne(() => PosSale, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'pos_sale_id', foreignKeyConstraintName: 'FK_pos_sale_returns_sale' })
  sale?: PosSale;

  /** The shift whose drawer paid the refund, which need not be the sale's. */
  @Column({ name: 'shift_id', type: 'uuid' })
  shiftId: string;

  @ManyToOne(() => PosShift, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'shift_id', foreignKeyConstraintName: 'FK_pos_sale_returns_shift' })
  shift?: PosShift;

  /** The branch the goods came back to: the refunding till's. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId: string | null;

  @IssuedAtBranch('FK_pos_sale_returns_branch')
  branch?: BranchRef | null;

  @Column({ name: 'terminal_id', type: 'varchar', length: 120 })
  terminalId: string;

  @Column({ type: 'jsonb' })
  items: PosSaleReturnItem[];

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull })
  subtotal: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull })
  tax: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull })
  total: number;

  @Column({ name: 'refund_method', type: 'varchar', length: 16 })
  refundMethod: TenderMethod;

  /** Every line of the sale returned whole, in this one return: the credit note annuls the sale. */
  @Column({ name: 'full_return', type: 'boolean' })
  fullReturn: boolean;

  /** More than thirty days after the sale: the price is refunded without its ITBIS (Reglamento 293-11, art. 8). */
  @Column({ type: 'boolean', default: false })
  late: boolean;

  @Column({ type: 'varchar', length: 500 })
  reason: string;

  @Column({ name: 'fiscal_number', type: 'varchar', length: 19, nullable: true })
  fiscalNumber: string | null;

  @Column({ name: 'fiscal_document_type', type: 'varchar', length: 8, nullable: true })
  fiscalDocumentType: string | null;

  @Column({ name: 'fiscal_sequence', type: 'bigint', nullable: true, transformer: numericTransformer })
  fiscalSequence: number | null;

  @Column({ name: 'fiscal_series', type: 'varchar', length: 16, nullable: true })
  fiscalSeries: string | null;

  /**
   * Expiry of the authorisation that covers `fiscalNumber`, stamped when it was drawn — see
   * `Invoice.fiscalNumberExpiresAt`. The Dominican e-CF declares it (`FechaVencimientoSecuencia`)
   * on every type but the 32 and the 34; the till's E31 went without it and never left (QA-06).
   */
  @Column({
    name: 'fiscal_number_expires_at',
    type: 'date',
    nullable: true,
    comment: 'Expiry of the authorisation that covers fiscal_number, stamped when it was drawn (FechaVencimientoSecuencia of the e-CF).',
  })
  fiscalNumberExpiresAt?: string | null;

  /**
   * What the authority asks of this note, frozen when it was issued: the sale's own answers, which a
   * note declares again — see `Invoice.fiscalAttributes`.
   */
  @Column({ name: 'fiscal_attributes', type: 'jsonb', default: () => `'{}'` })
  fiscalAttributes!: Record<string, string>;

  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId: string | null;

  @Column({ name: 'cost_journal_entry_id', type: 'uuid', nullable: true })
  costJournalEntryId: string | null;

  @Column({ name: 'cost_of_return', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  costOfReturn: number;

  @Column({ name: 'returned_by', type: 'uuid' })
  returnedBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /**
   * The transaction that wrote the document. Written only by the database (its snapshot trigger):
   * once it commits, what the document charged or refunded is frozen there, whatever code path
   * writes (PosDocumentsSnapshotImmutable1790131300000, ADR-0030). Never read or written by the
   * application; mapped so the schema and the entities describe one table.
   */
  @Column({
    type: 'bigint',
    name: 'sealed_by_transaction',
    nullable: true,
    select: false,
    insert: false,
    update: false,
    comment:
      'Transaction that wrote the document (pg_current_xact_id). Written only by its snapshot trigger; NULL on documents written before the guard existed.',
  })
  readonly sealedByTransaction?: string | null;
}
