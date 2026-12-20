import type { MovedLot } from '../../inventory/contracts/stock-lots.contract';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { ProductionOrder } from './production-order.entity';

/**
 * One report of output against a production order (audit 2026-11-07, INV-20).
 *
 * Reporting output is what moves the goods: the components leave `componentsWarehouseId` at their
 * cost, the finished good enters `warehouseId` carrying that material value, and the entry books
 * it — in one transaction, so a report either happened entirely or not at all. The kardex lines
 * point back here (`source_type = 'production_report'`), and the entry is idempotent per report.
 */
@Entity('production_reports')
@Index('UQ_production_reports_sequence', ['productionOrderId', 'sequence'], { unique: true })
@Index('IDX_production_reports_org_order', ['organizationId', 'productionOrderId'])
@Check(
  'CHK_production_reports_amounts',
  `"sequence" > 0 AND "quantity" > 0 AND "material_value" >= 0 AND "unit_cost" >= 0`,
)
export class ProductionReport extends BaseEntity {
  @Column({ name: 'production_order_id', type: 'uuid' })
  productionOrderId: string;

  // An order that reported output is not deleted (`removeOrder` refuses it, and so does this key).
  @ManyToOne(() => ProductionOrder, (order) => order.reports, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'production_order_id', foreignKeyConstraintName: 'FK_production_reports_order' })
  productionOrder?: ProductionOrder;

  /** 1, 2, 3… within the order: the report's reference is `<order number>/<sequence>`. */
  @Column({ type: 'integer' })
  sequence: number;

  @Column({ type: 'numeric', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  quantity: number;

  /** Where the finished good entered. */
  @Column({ name: 'warehouse_id', type: 'uuid' })
  warehouseId: string;

  @ManyToOne('Warehouse', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'warehouse_id', foreignKeyConstraintName: 'FK_production_reports_warehouse' })
  warehouse?: unknown;

  /** Where the components left from. */
  @Column({ name: 'components_warehouse_id', type: 'uuid' })
  componentsWarehouseId: string;

  @ManyToOne('Warehouse', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'components_warehouse_id', foreignKeyConstraintName: 'FK_production_reports_components_warehouse' })
  componentsWarehouse?: unknown;

  /** The cost of the components issued, carried into the finished good. */
  @Column({ name: 'material_value', type: 'numeric', precision: 18, scale: 2, transformer: numericTransformerNotNull })
  materialValue: number;

  /** `materialValue / quantity`: what each unit produced entered stock at. */
  @Column({ name: 'unit_cost', type: 'numeric', precision: 18, scale: 6, transformer: numericTransformerNotNull })
  unitCost: number;

  /** Null when the components were worth nothing on the books: there was no value to move. */
  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId: string | null;

  // `SET NULL`: removing an entry must never remove the report that produced it.
  @ManyToOne('JournalEntry', { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'journal_entry_id', foreignKeyConstraintName: 'FK_production_reports_journal_entry' })
  journalEntry?: unknown;

  @Column({ name: 'reported_by', type: 'uuid', nullable: true })
  reportedBy: string | null;

  /** The lots the output entered in, in stock units, as the kardex recorded them (V4). */
  @Column({ name: 'output_lots', type: 'jsonb', nullable: true })
  outputLots: MovedLot[] | null;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_production_reports_organization')
  organization?: TenantRef;
}
