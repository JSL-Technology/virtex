import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Product } from './product.entity';
import { Warehouse } from '../../supply-chain/entities/warehouse.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * How a reservation ended, or that it has not.
 *
 * - `OPEN`: part of it is still set aside (`quantityOpen > 0`).
 * - `FULFILLED`: the goods left for the document that reserved them (all of it consumed, or what
 *   was not consumed released when the document was issued).
 * - `RELEASED`: given back without leaving: the customer said no, the draft was discarded.
 * - `TRANSFERRED`: passed on to the document this one became — an accepted quote's to the invoice
 *   made from it, which holds the goods in a row of its own. The quote's row stays as the record
 *   that it held them, and until when.
 */
export enum StockReservationStatus {
  OPEN = 'OPEN',
  FULFILLED = 'FULFILLED',
  RELEASED = 'RELEASED',
  TRANSFERRED = 'TRANSFERRED',
}

/**
 * Goods set aside in one warehouse for one document that will take them later (audit 2026-11-07,
 * INV-07): an accepted quote — the company's sales order — and the invoice it becomes.
 *
 * ## The model
 *
 * One row per (document, product, warehouse). `quantity` is what was set aside; it ends as
 * `quantityConsumed` (left with the document), `quantityReleased` (given back),
 * `quantityTransferred` (passed on to the document this one became) and `quantityOpen` (still set
 * aside), which always add up to it (a CHECK says so).
 *
 * `stock_levels.quantity_reserved` is the sum of `quantityOpen` of the warehouse's open rows,
 * written in the same locked step by `StockLedgerService`, the only writer of both. What a
 * warehouse can promise or sell to anyone else is `quantity_on_hand − quantity_reserved`.
 *
 * The document is named by `(sourceType, sourceId)`, the same pair its stock movements carry, so
 * when the document's goods leave the ledger consumes the document's own reservation and nobody
 * else's. A reservation follows its document when it changes form: an accepted quote's passes to
 * the invoice made from it (`transfer`), which closes this row and opens the invoice's.
 *
 * Only what the warehouse has free is set aside — what is on hand and promised to nobody else, as
 * SAP's availability check confirms only the available quantity and Odoo reserves only what is
 * there. What is lacking is reported to whoever asked (the quote's acceptance says it) and never
 * reserved, so `quantity_reserved` never exceeds what was on hand when it was taken and no screen
 * shows a negative availability. Nothing else can take the reserved goods; a physical count that
 * finds fewer, or a credit note's annulment, does not wait for anyone.
 */
@Entity({ name: 'stock_reservations' })
@Index('IDX_stock_reservations_level', ['organizationId', 'productId', 'warehouseId'])
@Index('IDX_stock_reservations_source', ['organizationId', 'sourceType', 'sourceId'])
@Check('CHK_stock_reservations_quantity', '"quantity" > 0')
@Check(
  'CHK_stock_reservations_parts',
  '"quantity_open" >= 0 AND "quantity_consumed" >= 0 AND "quantity_released" >= 0 AND "quantity_transferred" >= 0 AND "quantity_open" + "quantity_consumed" + "quantity_released" + "quantity_transferred" = "quantity"',
)
@Check('CHK_stock_reservations_status', `("status" = 'OPEN') = ("quantity_open" > 0)`)
@Check('CHK_stock_reservations_status_values', `"status" IN ('OPEN', 'FULFILLED', 'RELEASED', 'TRANSFERRED')`)
// One open row per (document, product, warehouse): two lines or two calls add to it, and two
// concurrent ones cannot both open a row (the second waits on the first's lock, then adds).
@Index('UQ_stock_reservations_open', ['organizationId', 'sourceType', 'sourceId', 'productId', 'warehouseId'], {
  unique: true,
  where: `"status" = 'OPEN'`,
})
export class StockReservation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_stock_reservations_organization')
  organization?: TenantRef;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_stock_reservations_product' })
  product?: Product;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Warehouse, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'warehouse_id', foreignKeyConstraintName: 'FK_stock_reservations_warehouse' })
  warehouse?: Warehouse;

  @Column({ name: 'warehouse_id', type: 'uuid' })
  warehouseId: string;

  /** The document that holds it: `quote`, `invoice`. */
  @Column({ name: 'source_type', type: 'varchar', length: 40 })
  sourceType: string;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  /** The document's number, as a person reads it. */
  @Column({ type: 'varchar', length: 255 })
  reference: string;

  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantity: number;

  @Column({ name: 'quantity_open', type: 'decimal', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantityOpen: number;

  @Column({ name: 'quantity_consumed', type: 'decimal', precision: 18, scale: 6, default: 0, transformer: numericTransformerNotNull })
  quantityConsumed: number;

  @Column({ name: 'quantity_released', type: 'decimal', precision: 18, scale: 6, default: 0, transformer: numericTransformerNotNull })
  quantityReleased: number;

  @Column({ name: 'quantity_transferred', type: 'decimal', precision: 18, scale: 6, default: 0, transformer: numericTransformerNotNull })
  quantityTransferred: number;

  @Column({ type: 'varchar', length: 12, default: StockReservationStatus.OPEN })
  status: StockReservationStatus;

  /** Why what was left of it was given back: `rejected`, `discarded`, `issued`… */
  @Column({ name: 'close_reason', type: 'varchar', length: 40, nullable: true })
  closeReason: string | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
