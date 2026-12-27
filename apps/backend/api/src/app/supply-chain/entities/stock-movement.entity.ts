import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from 'typeorm';
import { StockLot } from '../../inventory/entities/stock-lot.entity';
import { Product } from '../../inventory/entities/product.entity';
import { Warehouse } from './warehouse.entity';
import { numericTransformer, numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

export type StockMovementType =
  /** What the company held when its books were opened, or when a product was created holding it. */
  | 'OPENING'
  | 'PURCHASE_RECEIPT'
  /** Goods back to the supplier, or a purchase undone (a voided vendor bill). */
  | 'PURCHASE_RETURN'
  | 'SALE_DISPATCH'
  /** Goods back from a customer: a credit note that restocks. */
  | 'SALE_RETURN'
  | 'ADJUSTMENT'
  /**
   * A change in what the goods are worth with no goods moving: a new unit cost set by an
   * adjustment. Quantity 0; `value` carries the amount, so the kardex explains every change in the
   * inventory's value and not only in its quantity.
   */
  | 'REVALUATION'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  /** A component consumed by a production report (`source_type = 'production_report'`). */
  | 'PRODUCTION_ISSUE'
  /** The finished good a production report brought in, carrying its components' value. */
  | 'PRODUCTION_RECEIPT';

/**
 * Audit trail of every quantity change for a product — the stock ledger (kardex).
 *
 * Moved from inventory/entities/warehouse.entity.ts — stock movements are warehouse history and
 * belong to supply-chain, not the product catalogue.
 *
 * It existed and nothing wrote it: `productId` was mapped to a stray varchar column beside the real
 * `product_id` foreign key, so the entity could not have been saved even if something had tried. A
 * goods receipt now records one row per line (QA C-07), with the document it came from, so "why
 * did the stock of this item change?" has an answer.
 */
@Entity({ name: 'stock_movements' })
@Index('IDX_stock_movements_product_date', ['productId', 'date'])
@Index('IDX_stock_movements_org_warehouse_date', ['organizationId', 'warehouseId', 'date'])
@Index('IDX_stock_movements_lot', ['organizationId', 'lotId'])
@Index('IDX_stock_movements_source', ['organizationId', 'sourceType', 'sourceId'])
@Index('IDX_stock_movements_reverses', ['organizationId', 'reversesSourceType', 'reversesSourceId'])
export class StockMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // A product with a stock history is deactivated, not deleted (QA C-03); checked at commit so the
  // tenant's own delete, which removes both, still goes through.
  @ManyToOne(() => Product, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  /**
   * Where the goods moved. Every movement has one: the kardex is read per warehouse, and a
   * company-wide line could not be placed on any shelf. Rows from before warehouses were tracked
   * were assigned to the company's default warehouse when this column was added.
   */
  @ManyToOne(() => Warehouse, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'warehouse_id', foreignKeyConstraintName: 'FK_stock_movements_warehouse' })
  warehouse?: Warehouse;

  @Column({ name: 'warehouse_id', type: 'uuid' })
  warehouseId: string;

  /** The tenant, recorded directly so the ledger can be read without joining the catalogue. */
  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  /** Signed: positive in, negative out. */
  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantity: number;

  /** Unit cost of the movement, in the books' currency. */
  @Column({ type: 'decimal', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  cost: number;

  /**
   * The value booked for this movement, when the document that moved it booked one.
   *
   * `quantity × cost` rounded per row does not always add up to what the books carry: a shortfall
   * of 2.25 at 5.50 is 12.375, and the ledger can only hold cents. Where the posting computed the
   * value itself — as the difference between the rounded valuations before and after, so the
   * stock report and the ledger agree to the cent — it is stored here and the kardex shows it.
   * Null for movements that never stated one; the kardex falls back to `quantity × cost`.
   */
  @Column({ type: 'decimal', precision: 18, scale: 2, nullable: true, transformer: numericTransformer })
  value: number | null;

  @Column()
  type: StockMovementType;

  /** The human reference: the order number, the invoice number. */
  @Column()
  reference: string;

  /** What produced it — `purchase_order_receipt`, `vendor_bill`… — and its id. */
  @Column({ name: 'source_type', type: 'varchar', length: 40, nullable: true })
  sourceType: string | null;

  @Column({ name: 'source_id', type: 'uuid', nullable: true })
  sourceId: string | null;

  /**
   * The lot or serial it moved, for a product tracked by lot or serial (V4); null otherwise. A
   * document that moves several lots of one product writes one line per lot.
   */
  @ManyToOne(() => StockLot, { onDelete: 'NO ACTION', nullable: true })
  @JoinColumn({ name: 'lot_id', foreignKeyConstraintName: 'FK_stock_movements_lot' })
  lot?: StockLot | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  /**
   * The document whose movement this one undoes — the invoice a credit note returns goods of, the
   * receipt a void sends back (V4). A reversal of a tracked product moves exactly the lots that
   * document moved, net of what earlier reversals already undid; this is how it knows.
   */
  @Column({ name: 'reverses_source_type', type: 'varchar', length: 40, nullable: true })
  reversesSourceType: string | null;

  @Column({ name: 'reverses_source_id', type: 'uuid', nullable: true })
  reversesSourceId: string | null;

  @CreateDateColumn()
  date: Date;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_stock_movements_organization')
  organization?: TenantRef;
}
