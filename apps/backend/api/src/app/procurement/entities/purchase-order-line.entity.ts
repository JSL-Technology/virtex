import { NotAudited } from '../../audit/audited.decorator';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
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
@NotAudited('a line of an audited document: audited through the document, as one business event')
@Entity('purchase_order_lines')
// The partial index the tax link is read through (ARQ-05): only a line that names its tax.
@Index('IDX_purchase_order_lines_tax', ['taxId'], { where: '"tax_id" IS NOT NULL' })
@Index('IDX_purchase_order_lines_order', ['orderId'])
/** The upper bound — ordered plus the company's over-delivery tolerance — is a trigger (CMP-15). */
@Index('IDX_purchase_order_lines_agreement_line', ['agreementLineId'], { where: '"agreement_line_id" IS NOT NULL' })
@Check('CHK_purchase_order_lines_received_not_negative', '"received_quantity" >= 0')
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

  /**
   * The tax of the company's catalogue the line bears (ARQ-05). The rate below is derived from it
   * when it is named, and checked against the rates in force when it is not. Named, not imported:
   * the purchase does not depend on Taxes' classes to hold the reference.
   */
  @Column({ name: 'tax_id', type: 'uuid', nullable: true })
  taxId?: string | null;

  @ManyToOne('Tax', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'tax_id', foreignKeyConstraintName: 'FK_purchase_order_lines_tax' })
  tax?: unknown;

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

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  /** The agreement line this line draws on, for an order released against an agreement (CMP-15). */
  @Column({ name: 'agreement_line_id', type: 'uuid', nullable: true })
  agreementLineId: string | null;

  @ManyToOne('PurchaseAgreementLine', { nullable: true, onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'agreement_line_id', foreignKeyConstraintName: 'FK_purchase_order_lines_agreement_line' })
  agreementLine?: unknown;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_purchase_order_lines_organization')
  organization?: TenantRef;
}
