import { Audited } from '../../audit/audited.decorator';
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, VersionColumn, Check } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull, numericTransformerWithDefault } from '../../common/database/numeric.transformer';
import { Supplier } from '../../suppliers/entities/supplier.entity';
import { PurchaseOrderLine } from './purchase-order-line.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { BranchRef, IssuedAtBranch } from '../../organizations/contracts/branch.contract';

export enum PurchaseOrderStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  /** Sent to the supplier. From here on it is a commitment they have seen. */
  SENT = 'SENT',
  PARTIALLY_RECEIVED = 'PARTIALLY_RECEIVED',
  RECEIVED = 'RECEIVED',
  /**
   * Closed short (audit 2026-11-07, CMP-15): the outstanding balance will not be delivered. What
   * was received stays received and can still be billed; nothing more can be received.
   */
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

/**
 * An order placed with a supplier.
 *
 * ## Why it posts nothing
 *
 * A purchase order is a *commitment*, not a transaction. Nothing has been bought, nothing is owed
 * and nothing has moved until the goods or the invoice arrive, and the ledger is a record of what
 * happened rather than of what was agreed. So this document touches no account and moves no stock:
 * the vendor bill already debits inventory and credits payables when it is approved, and posting
 * here as well would count every purchase twice.
 *
 * What it does carry is the link both directions — which requisition it came from, and which bills
 * settled it — because that chain is what lets anybody answer "was this authorised, and did we get
 * what we ordered at the price we agreed?", which is the entire point of running purchasing
 * through a system rather than through email.
 *
 * ## What existed
 *
 * Nothing. The purchasing screen listed four orders — `PO-2025-001 OfiSuministros SRL $1,250.00
 * Sent` and three more — as literals in the browser bundle, identical for every tenant of the
 * product, with no table, no endpoint and no way to create a fifth.
 */
@Index('IDX_purchase_orders_org_branch', ['organizationId', 'branchId'])
@Audited()
@Check('CHK_purchase_orders_currency_code', `"currency_code" ~ '^[A-Z]{3}$'`)
@Entity('purchase_orders')
@Index('IDX_purchase_orders_org_number', ['organizationId', 'number'], { unique: true })
@Index('IDX_purchase_orders_org_status', ['organizationId', 'status'])
@Index('IDX_purchase_orders_agreement', ['agreementId'], { where: '"agreement_id" IS NOT NULL' })
export class PurchaseOrder extends BaseEntity {
  /** `PO-2026-000042`. Consecutive per tenant and year. */
  @Column()
  number: string;

  @Column({ name: 'supplier_id', type: 'uuid' })
  supplierId: string;

  @ManyToOne(() => Supplier, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'supplier_id', foreignKeyConstraintName: 'FK_purchase_orders_supplier' })
  supplier: Supplier;

  @Column({ name: 'order_date', type: 'date' })
  orderDate: string;

  /** When the supplier promised it. Null until they say.  */
  @Column({ name: 'expected_date', type: 'date', nullable: true })
  expectedDate: string | null;

  /** The branch that ordered, and where the goods are expected. Null for a company without branches. */
  @Column({ name: 'branch_id', type: 'uuid', nullable: true })
  branchId: string | null;

  @IssuedAtBranch('FK_purchase_orders_branch')
  branch?: BranchRef | null;

  @Column({
    type: 'enum',
    enum: PurchaseOrderStatus,
    default: PurchaseOrderStatus.DRAFT,
  })
  status: PurchaseOrderStatus;

  // Stated by every writer, never assumed (migration DocumentCurrencyWithoutDefault).
  @Column({ name: 'currency_code', type: 'varchar', length: 3 })
  currencyCode: string;

  @Column('decimal', {
    name: 'exchange_rate',
    precision: 18,
    scale: 6,
    default: 1,
    transformer: numericTransformerWithDefault,
  })
  exchangeRate: number;

  @Column('decimal', {
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  subtotal: number;

  @Column('decimal', {
    name: 'tax_total',
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxTotal: number;

  @Column('decimal', {
    precision: 18,
    scale: 2,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  total: number;

  /** The requisition this order fulfils, where it came from one. */
  @Column({ name: 'requisition_id', type: 'uuid', nullable: true })
  requisitionId: string | null;

  /**
   * The request for quotation and the quotation this order was awarded from, or the agreement it
   * was released against (CMP-15). Such an order carries that document's terms.
   */
  @Column({ name: 'rfq_id', type: 'uuid', nullable: true })
  rfqId: string | null;

  @ManyToOne('PurchaseRfq', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'rfq_id', foreignKeyConstraintName: 'FK_purchase_orders_rfq' })
  rfq?: unknown;

  @Column({ name: 'supplier_quote_id', type: 'uuid', nullable: true })
  supplierQuoteId: string | null;

  @ManyToOne('SupplierQuote', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'supplier_quote_id', foreignKeyConstraintName: 'FK_purchase_orders_supplier_quote' })
  supplierQuote?: unknown;

  @Column({ name: 'agreement_id', type: 'uuid', nullable: true })
  agreementId: string | null;

  @ManyToOne('PurchaseAgreement', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'agreement_id', foreignKeyConstraintName: 'FK_purchase_orders_agreement' })
  agreement?: unknown;

  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId: string | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  /** When and why the outstanding balance was closed (CMP-15). */
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ name: 'close_reason', type: 'text', nullable: true })
  closeReason: string | null;

  @Column({ name: 'cancellation_reason', type: 'text', nullable: true })
  cancellationReason: string | null;

  /**
   * Why the approver sent it back, and who did, when (QA A-11). Cleared when the order is
   * submitted again; until then the requester sees what to correct.
   */
  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'rejected_by_user_id', type: 'uuid', nullable: true })
  rejectedByUserId: string | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @OneToMany(() => PurchaseOrderLine, (line) => line.order, { cascade: true })
  lines: PurchaseOrderLine[];

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_purchase_orders_organization')
  organization?: TenantRef;

  /**
   * Optimistic-concurrency counter: changes whenever the document does. A decision (approve,
   * reject) carries the version its author saw, and is refused when it no longer matches
   * (`assertExpectedVersion`, QA-003) — so nobody approves content they did not read.
   */
  @VersionColumn({ default: 1 })
  version!: number;
}
