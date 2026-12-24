import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Product } from './product.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import type { StockLotLevel } from './stock-lot-level.entity';

/**
 * Whether a lot may leave for a customer.
 *
 * - `ACTIVE`: it may, unless it has expired.
 * - `QUARANTINE`: held — awaiting inspection, or a doubt about it (V12 releases it). Counts,
 *   write-offs, returns to the supplier and a transfer that names it (to a quarantine area) may
 *   still move it; a sale or a production issue may not, and no document takes it by FEFO.
 * - `RECALLED`: withdrawn from sale for good. Its goods can only be written off or sent back.
 */
export enum StockLotStatus {
  ACTIVE = 'ACTIVE',
  QUARANTINE = 'QUARANTINE',
  RECALLED = 'RECALLED',
}

/**
 * One lot — or one serial number — of one product (V4, lots, serials and expiry).
 *
 * ## The model
 *
 * A product whose `trackingMethod` is `LOT` or `SERIAL_NUMBER` holds its stock in lots: every
 * movement of it names the lot it moved (`stock_movements.lot_id`), and `stock_lot_levels` keeps
 * the balance of each lot in each warehouse. A serial is a lot that holds at most one unit, company
 * wide. The three balances agree by construction, because `StockLedgerService.move` — the only
 * writer of stock — writes them in one locked step: the lots of a product in a warehouse add up to
 * `stock_levels.quantity_on_hand`, and those add up to `products.stock`.
 *
 * The code is the one printed on the goods: the manufacturer's lot, or the serial number. It is
 * unique per product, not per company — two suppliers may both ship a lot «A1».
 *
 * ## Expiry
 *
 * `expiryDate` is the last day the goods may be sold. Goods leave first-expired-first-out (FEFO)
 * when the document does not say which lot, and an expired lot is never sold: a sale that names it
 * is refused, and FEFO skips it. It can still be written off, counted or sent back.
 *
 * ## Recall
 *
 * A recall stops the lot at once (`RECALLED`) and answers, from the kardex, who it came from and
 * who it went to (`StockLotsService.trace`), in one query per direction.
 */
@Entity({ name: 'stock_lots' })
@Index('UQ_stock_lots_product_code', ['organizationId', 'productId', 'code'], { unique: true })
@Index('IDX_stock_lots_expiry', ['organizationId', 'expiryDate'])
@Check('CHK_stock_lots_status', `"status" IN ('ACTIVE', 'QUARANTINE', 'RECALLED')`)
@Check('CHK_stock_lots_code', `length(btrim("code")) > 0`)
@Check('CHK_stock_lots_recall', `("status" = 'RECALLED') = ("recalled_at" IS NOT NULL)`)
export class StockLot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_stock_lots_organization')
  organization?: TenantRef;

  // A lot that moved cannot lose its product: the kardex names both.
  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_stock_lots_product' })
  product?: Product;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  /** The lot or serial number as printed on the goods. */
  @Column({ type: 'varchar', length: 80 })
  code: string;

  /** The last day it may be sold; null for goods that do not expire. */
  @Column({ name: 'expiry_date', type: 'date', nullable: true })
  expiryDate: string | null;

  /** When it was made, as the supplier states it. */
  @Column({ name: 'manufactured_on', type: 'date', nullable: true })
  manufacturedOn: string | null;

  @Column({ type: 'varchar', length: 16, default: StockLotStatus.ACTIVE })
  status: StockLotStatus;

  /** Why it was held or recalled. */
  @Column({ name: 'status_reason', type: 'varchar', length: 500, nullable: true })
  statusReason: string | null;

  @Column({ name: 'recalled_at', type: 'timestamptz', nullable: true })
  recalledAt: Date | null;

  @Column({ name: 'recalled_by_user_id', type: 'uuid', nullable: true })
  recalledByUserId: string | null;

  @OneToMany('StockLotLevel', 'lot')
  levels?: StockLotLevel[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
