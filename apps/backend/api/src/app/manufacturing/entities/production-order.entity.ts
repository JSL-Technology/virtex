
import { Entity, Column, ManyToOne, OneToMany, JoinColumn, Index, Check } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { BillOfMaterial } from './bill-of-material.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import type { ProductionOrderComponent } from './production-order-component.entity';
import type { ProductionReport } from './production-report.entity';

export enum ProductionStatus {
  PLANNED = 'PLANNED',
  RELEASED = 'RELEASED',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED'
}

@Entity('production_orders')
// An order number is a per-tenant series, not a global one. The `unique: true` on the column made
// it global, so the first tenant to book `PO-0001` blocked it for every other tenant.
@Index('IDX_production_orders_org_order_number', ['organizationId', 'orderNumber'], {
  unique: true,
})
// The status moves only through the order's transitions (release, report output, complete, cancel),
// and each one stamps its date: an order cannot say it is closed without saying when (INV-20).
@Check('CHK_production_orders_released', `"status" NOT IN ('RELEASED', 'IN_PROGRESS', 'COMPLETED') OR "released_at" IS NOT NULL`)
@Check('CHK_production_orders_completed', `("status" = 'COMPLETED') = ("completed_at" IS NOT NULL)`)
@Check('CHK_production_orders_cancelled', `("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)`)
@Check('CHK_production_orders_quantities', `"quantityPlanned" > 0 AND "quantityProduced" >= 0`)
export class ProductionOrder extends BaseEntity {
  @Column()
  orderNumber: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  // The product it makes, a key to the catalogue (INV-21). Typed loosely and named by string:
  // manufacturing depends on inventory's port, not on its entity.
  @ManyToOne('Product', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_production_orders_product' })
  product?: unknown;

  @ManyToOne(() => BillOfMaterial, { onDelete: 'NO ACTION', deferrable: 'INITIALLY DEFERRED' })
  @JoinColumn({ name: 'bill_of_material_id' })
  billOfMaterial: BillOfMaterial;

  @Column({ name: 'bill_of_material_id', type: 'uuid', nullable: true })
  billOfMaterialId: string;

  // Read back as numbers, not the driver's strings (audit 2026-11-07, INV-21).
  @Column({ type: 'decimal', precision: 10, scale: 2, transformer: numericTransformerNotNull })
  quantityPlanned: number;

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0, transformer: numericTransformerNotNull })
  quantityProduced: number;

  @Column({
    type: 'enum',
    enum: ProductionStatus,
    default: ProductionStatus.PLANNED
  })
  status: ProductionStatus;

  @Column({ name: 'start_date', type: 'timestamptz', nullable: true })
  startDate: Date;

  @Column({ name: 'end_date', type: 'timestamptz', nullable: true })
  endDate: Date;

  /** When it was handed to the floor and its bill of materials copied onto it. */
  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ name: 'cancellation_reason', type: 'varchar', length: 500, nullable: true })
  cancellationReason: string | null;

  /** The bill of materials as released, per unit of output, with what has been issued. */
  @OneToMany('ProductionOrderComponent', 'productionOrder')
  components?: ProductionOrderComponent[];

  /** Each report of output, with the goods it moved and the entry that booked it. */
  @OneToMany('ProductionReport', 'productionOrder')
  reports?: ProductionReport[];

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_production_orders_organization')
  organization?: TenantRef;
}
