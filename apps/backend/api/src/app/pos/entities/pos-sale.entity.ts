import { IdentityDocumentType } from '../../localization/contracts/identity-document-catalogue.contract';
import { Audited } from '../../audit/audited.decorator';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { Organization } from '../../organizations/entities/organization.entity';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';
import { PosSigningLease } from './pos-signing-lease.entity';

export enum PosSaleStatus {
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}

/**
 * One line as the SERVER priced it. Name, price and tax come from the catalogue at the moment of
 * sale, never from the till: the till only says which product and how many.
 */
export interface PosSaleItem {
  productId: string;
  productName: string;
  price: number;
  /** The default price list that priced the line, when one did (FAC-PL-01). */
  priceListId?: string | null;
  quantity: number;
  taxRate: number;
  lineSubtotal: number;
  lineTax: number;
  /** A service line: reported as services in the 607 and credited to service revenue. */
  isService?: boolean;
}

/** One tender of a till sale. */
export interface PosPayment {
  method: 'cash' | 'card' | 'transfer' | 'other';
  amount: number;
  /** Card or transfer reference, when the cashier keyed one in. */
  reference?: string | null;
}

/**
 * A completed point-of-sale transaction and the lines that made it up.
 *
 * Consolidated from special-enigma's `PosSale`/`PosSaleItem`. The lines are stored as JSON rather
 * than a child table: a POS ticket is an immutable record of what was rung up, never edited
 * line-by-line afterwards, so the relational overhead buys nothing. `invoiceId` links to a fiscal
 * invoice when one is issued for the sale, and is null for a plain till receipt.
 */
@Index('IDX_pos_sales_org_branch', ['organizationId', 'branchId'])
@Audited()
@Entity({ name: 'pos_sales' })
@Check('CHK_pos_sales_fiscal_attributes', `jsonb_typeof("fiscal_attributes") = 'object'`)
@Check('CHK_pos_sales_buyer_named', `"customer_tax_id" IS NULL OR "customerName" IS NOT NULL`)
// The buyer's number and the document it is, or neither: the parties' own rule (L-8a), on the
// document that names them (migration DocumentBuyersStateTheirDocument1790203770000, L-8b).
@Check(
  'CK_pos_sales_customer_tax_id_document',
  `("customer_tax_id" IS NULL AND "customer_tax_id_type" IS NULL AND "customer_tax_id_country" IS NULL)
    OR ("customer_tax_id" IS NOT NULL AND btrim("customer_tax_id") <> '' AND "customer_tax_id_type" IS NOT NULL AND "customer_tax_id_country" IS NOT NULL)`,
)
@Index('IDX_pos_sales_org_created', ['organizationId', 'createdAt'])
@Index('UQ_pos_sales_org_idempotency_key', ['organizationId', 'idempotencyKey'], { unique: true, where: '"idempotency_key" IS NOT NULL' })
@Index('IDX_pos_sales_org_shift', ['organizationId', 'shiftId'])
@Index('IDX_pos_sales_offline_lease', ['offlineLeaseId'], { where: '"offline_lease_id" IS NOT NULL' })
@Index('IDX_pos_sales_offline_attempt', ['organizationId', 'offlineAttemptKey'], { where: '"offline_attempt_key" IS NOT NULL' })
// A comprobante is issued once per company, whichever document carries it (PosSaleAccounting).
// The receipts already drawn from a range, for registering a new range that must not overlap them.
@Index('IDX_pos_sales_fiscal_sequence', ['organizationId', 'fiscalDocumentType', 'fiscalSeries', 'fiscalSequence'], {
  where: '"fiscal_sequence" IS NOT NULL',
})
// A ticket voided because the authority holds no valid e-CF for it — rejected, or never received —
// never existed fiscally: the number it carried, where the authority did not spend it, goes to the
// next ticket (audit 2026-12-12, N-02; QA-05).
@Index('UQ_pos_sales_org_fiscal_number', ['organizationId', 'fiscalNumber'], {
  unique: true,
  where: '"fiscal_number" IS NOT NULL AND "fiscal_rejected_at" IS NULL',
})
export class PosSale {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** `uuid` with the migration's own index and foreign-key names. See `PosShift`. */
  @Index('IDX_pos_sales_org')
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** The branch this was issued from — see `IssuedAtBranch`. Null for a company without branches, and for documents that predate them. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId: string | null;

  @IssuedAtBranch('FK_pos_sales_branch')
  branch?: BranchRef | null;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'organization_id',
    foreignKeyConstraintName: 'FK_pos_sales_organization',
  })
  organization: Organization;

  @Column({ length: 120 })
  terminalId: string;

  @Column({ type: 'uuid', nullable: true })
  shiftId: string | null;

  /** Who rang the sale. */
  @Column({ type: 'uuid', nullable: true })
  cashierId: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  items: PosSaleItem[];

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  subtotal: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  tax: number;

  @Column({ type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  total: number;

  @Column({ type: 'varchar', length: 60, nullable: true })
  paymentMethod: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  customerName: string | null;

  /**
   * The buyer's tax identifier, when they gave one for their tax credit: the sale is then the
   * market's taxpayer document (DO: crédito fiscal, E31 / B01) instead of the consumer's receipt.
   */
  @Column({ name: 'customer_tax_id', type: 'varchar', length: 20, nullable: true })
  customerTaxId: string | null;

  /**
   * Which document `customerTaxId` is, by the identity-document catalogue's key, resolved when the
   * sale was rung (L-8b): the e-CF names an RNC or a cédula by the document, never by the shape of
   * the number. Both or neither, with the number (`CK_pos_sales_customer_tax_id_document`).
   */
  @Column({ name: 'customer_tax_id_type', type: 'varchar', length: 32, nullable: true })
  customerTaxIdType: string | null;

  /** The country that issued it, the catalogue's own (`FK_pos_sales_customer_tax_id_document`). */
  @Column({ name: 'customer_tax_id_country', type: 'char', length: 2, nullable: true })
  customerTaxIdCountry: string | null;

  /** The catalogue entry the buyer's document is; declared for its foreign key. */
  @ManyToOne(() => IdentityDocumentType, { nullable: true })
  @JoinColumn([
    { name: 'customer_tax_id_country', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_pos_sales_customer_tax_id_document' },
    { name: 'customer_tax_id_type', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_pos_sales_customer_tax_id_document' },
  ])
  customerTaxIdDocument?: IdentityDocumentType | null;

  /** Each tender of the sale — one for a plain payment, several for a mixed one (QA C-04). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  payments: PosPayment[];

  /** What the customer handed over in cash, when they paid in cash. */
  @Column({ name: 'amount_tendered', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformer, nullable: true })
  amountTendered: number | null;

  /** The change returned, always out of the cash tendered. */
  @Column({ name: 'change_due', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  changeDue: number;

  @Column({ type: 'uuid', nullable: true })
  invoiceId: string | null;

  @Column({ type: 'enum', enum: PosSaleStatus, default: PosSaleStatus.PAID })
  status: PosSaleStatus;

  /** When a supervisor voided the sale; null while it stands. */
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt: Date | null;

  /** Who voided it — always a holder of `pos:manage_shifts`. */
  @Column({ name: 'voided_by_id', type: 'uuid', nullable: true })
  voidedById: string | null;

  /** Why, in the supervisor's words. Required to void. */
  @Column({ name: 'void_reason', type: 'varchar', length: 255, nullable: true })
  voidReason: string | null;

  /**
   * When the ticket was voided because the authority holds no valid e-CF for it: one it rejected
   * (audit 2026-12-12, N-02), or one it never received (QA-05). It never existed fiscally, its
   * number leaves the unique index and, where the authority did not spend it, is handed to the next
   * ticket. Null for every other ticket, voided or not. The column is named after the first of the
   * two causes, and stays so: the previous version of the product reads it.
   */
  @Column({ name: 'fiscal_rejected_at', type: 'timestamptz', nullable: true })
  fiscallyVoidAt?: Date | null;

  /** The revenue entry: cash/bank against revenue and output tax (QA R3-C02). */
  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId: string | null;

  /** The cost-of-sale entry, when stocked goods left the warehouse. */
  @Column({ name: 'cost_journal_entry_id', type: 'uuid', nullable: true })
  costJournalEntryId: string | null;

  /** What the goods cost when they left, valued as the kardex valued them. */
  @Column({ name: 'cost_of_sale', type: 'numeric', precision: 14, scale: 2, transformer: numericTransformerNotNull, default: 0 })
  costOfSale: number;

  /**
   * The authority's receipt printed on the ticket, when the market hands consumers one from the
   * till (`MarketNumbering.tillReceiptType`) and the company holds a range in force for it.
   */
  @Column({ name: 'fiscal_number', type: 'varchar', length: 19, nullable: true })
  fiscalNumber: string | null;

  @Column({ name: 'fiscal_document_type', type: 'varchar', length: 8, nullable: true })
  fiscalDocumentType: string | null;

  /** The consecutive and series the receipt was drawn as — see `Invoice.fiscalSequence`. */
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

  /** What the authority asks of this receipt, frozen when it was rung — see `Invoice.fiscalAttributes`. */
  @Column({ name: 'fiscal_attributes', type: 'jsonb', default: () => `'{}'` })
  fiscalAttributes!: Record<string, string>;

  /** When the till rang it: for a sale rung offline, the till's moment, not the server's. */
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /**
   * When the server received a sale the till rang while it could not reach it; null for every sale
   * rung online. Migration `PosOfflineNumbers1790060000000`.
   */
  @Column({ name: 'offline_synced_at', type: 'timestamptz', nullable: true })
  offlineSyncedAt?: Date | null;

  /** The authorisation its till signed its electronic document under (R-05); null for every other sale. */
  @Column({ name: 'offline_lease_id', type: 'uuid', nullable: true })
  offlineLeaseId?: string | null;

  /** RESTRICT: the lease is part of the evidence of a document the customer holds. */
  @ManyToOne(() => PosSigningLease, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'offline_lease_id', foreignKeyConstraintName: 'FK_pos_sales_offline_lease' })
  offlineLease?: PosSigningLease | null;

  /**
   * The key of the online request this offline sale stood in for, if the till had sent one. A sale
   * recorded under it (`idempotencyKey`) is the same purchase twice; one that arrives later is refused.
   */
  @Column({ name: 'offline_attempt_key', type: 'varchar', length: 255, nullable: true })
  offlineAttemptKey?: string | null;

  /**
   * The till's `Idempotency-Key` for the request that rang it, written in the sale's own
   * transaction: the proof that a retried request already produced this sale (audit 2026-12-14,
   * P-01). Migration `PosSaleIdempotencyKey1790131600000`.
   */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 255, nullable: true })
  idempotencyKey?: string | null;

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
