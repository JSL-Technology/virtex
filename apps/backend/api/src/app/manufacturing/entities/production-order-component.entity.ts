import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { ProductionOrder } from './production-order.entity';

/**
 * One component of a released production order: the bill of materials as it stood at release, per
 * unit of output, and what has been issued against it (audit 2026-11-07, INV-20).
 *
 * The order keeps its own copy because it is a commitment to the floor: editing the bill afterwards
 * changes what the next order consumes, not what this one has already been planned and partly
 * built with. `quantityIssued` and `valueIssued` add up the reports, so the order says what it
 * really consumed beside what it planned to.
 */
@Entity('production_order_components')
@Index('UQ_production_order_components_line', ['productionOrderId', 'lineNumber'], { unique: true })
@Index('UQ_production_order_components_product', ['productionOrderId', 'componentProductId'], { unique: true })
@Check(
  'CHK_production_order_components_quantities',
  `"quantity_per_unit" > 0 AND "quantity_issued" >= 0 AND "value_issued" >= 0`,
)
export class ProductionOrderComponent extends BaseEntity {
  @Column({ name: 'production_order_id', type: 'uuid' })
  productionOrderId: string;

  @ManyToOne(() => ProductionOrder, (order) => order.components, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'production_order_id', foreignKeyConstraintName: 'FK_production_order_components_order' })
  productionOrder?: ProductionOrder;

  @Column({ name: 'component_product_id', type: 'uuid' })
  componentProductId: string;

  // The foreign key in the model (`check:schema-drift`): a product an order was released with is
  // not deleted from under it — it is deactivated, as the product's own removal rule says.
  @ManyToOne('Product', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'component_product_id', foreignKeyConstraintName: 'FK_production_order_components_product' })
  componentProduct?: unknown;

  @Column({ name: 'line_number', type: 'integer' })
  lineNumber: number;

  /** In the component's stock unit, per unit of the finished good. */
  @Column({ name: 'quantity_per_unit', type: 'numeric', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantityPerUnit: number;

  @Column({ name: 'quantity_issued', type: 'numeric', precision: 18, scale: 6, default: 0, transformer: numericTransformerNotNull })
  quantityIssued: number;

  /** What the issued quantity was worth at the cost it left the warehouse at. */
  @Column({ name: 'value_issued', type: 'numeric', precision: 18, scale: 2, default: 0, transformer: numericTransformerNotNull })
  valueIssued: number;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_production_order_components_organization')
  organization?: TenantRef;
}
