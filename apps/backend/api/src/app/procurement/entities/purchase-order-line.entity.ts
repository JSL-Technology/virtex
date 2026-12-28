import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull, numericTransformerWithDefault } from '../../common/database/numeric.transformer';
import { Product } from '../../inventory/entities/product.entity';
import { PurchaseOrder } from './purchase-order.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * One line of an order: what, how much, at what agreed price.
 *
 * `receivedQuantity` is what makes the order answerable later. Without it the only question a
 * purchase order can answer is "what did we ask for"; with it, it can answer "what is still
 * outstanding", which is the one a buyer asks every day.
 */
@Entity('purchase_order_lines')
@Index('IDX_purchase_order_lines_order', ['orderId'])
/** The upper bound — ordered plus the company's over-delivery tolerance — is a trigger (CMP-15). */
@Index('IDX_purchase_order_lines_agreement_line', ['agreementLineId'], { where: '"agreement_line_id" IS NOT NULL' })
@Check('CHK_purchase_order_lines_received_not_negative', '"received_quantity" >= 0')
@Check('CHK_purchase_order_lines_stock_factor', '"stock_factor" > 0')
export class PurchaseOrderLine extends BaseEntity {
  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => PurchaseOrder, (order) => order.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'FK_purchase_order_lines_order' })
  order: PurchaseOrder;

  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId: string | null;

  // ON DELETE RESTRICT (QA C-03): a document outlives any change of mind about the master data it
  // names. See migration ProtectReferencedMasterData.
  @ManyToOne(() => Product, { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'FK_purchase_order_lines_product',
  })
  product: Product | null;

  @Column({ type: 'text' })
  description: string;

  @Column('decimal', {
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  quantity: number;

  /** How much of it has actually arrived. Drives the order's own status. */
  @Column('decimal', {
    name: 'received_quantity',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  receivedQuantity: number;

  /**
   * How much of it the supplier has invoiced. With `receivedQuantity` and `quantity` it completes
   * the three-way match: ordered, received, billed. A bill line that names this order line clears
   * the goods-received-not-invoiced balance for the received part instead of receiving them again.
   */
  @Column('decimal', {
    name: 'billed_quantity',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  billedQuantity: number;

  /** The price agreed with the supplier — not the catalogue's, which is what we would sell it for. */
  @Column('decimal', {
    name: 'unit_price',
    precision: 18,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  unitPrice: number;

  /** Consumption-tax rate as a fraction (0.18 = 18 %), as it will appear on the bill. */
  @Column('decimal', {
    name: 'tax_rate',
    precision: 9,
    scale: 6,
    default: 0,
    transformer: numericTransformerNotNull,
  })
  taxRate: number;

  @Column({ name: 'unit_of_measure', type: 'varchar', length: 16, default: 'UND' })
  unitOfMeasure: string;

  /**
   * Stock units one unit of this line holds — 24 for a box of 24 of a product stocked by the piece
   * (INV-14). Resolved when the line is written and frozen: a packaging changed later does not
   * change what the document moves. 1 for a line in the stock unit, and for every line written
   * before conversions existed, which moved one-for-one.
   */
  @Column('decimal', { name: 'stock_factor', precision: 24, scale: 12, default: 1, transformer: numericTransformerWithDefault })
  stockFactor: number;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  /** The agreement line this line draws on, for an order released against an agreement (CMP-15). */
  @Column({ name: 'agreement_line_id', type: 'uuid', nullable: true })
  agreementLineId: string | null;

  @ManyToOne('PurchaseAgreementLine', { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'agreement_line_id', foreignKeyConstraintName: 'FK_purchase_order_lines_agreement_line' })
  agreementLine?: unknown;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_purchase_order_lines_organization')
  organization?: TenantRef;
}
