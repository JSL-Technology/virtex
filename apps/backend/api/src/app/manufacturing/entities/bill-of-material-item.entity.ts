
import { Entity, Column, ManyToOne, JoinColumn, Index, Check } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import type { BillOfMaterial } from './bill-of-material.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';

@Entity('bill_of_material_items')
// A bill keeps its lines in the order they were typed: an order released from it lists its
// components in that order (INV-20).
@Index('UQ_bill_of_material_items_line', ['billOfMaterialId', 'lineNumber'], { unique: true })
@Check('CHK_bill_of_material_items_line_number', `"line_number" > 0`)
export class BillOfMaterialItem extends BaseEntity {
  // A line exists only on its bill: one dropped from the bill's item set is deleted, not left with
  // a null bill that the NOT NULL column refuses (`updateBom` replaces the set explicitly).
  @ManyToOne('BillOfMaterial', 'items', { onDelete: 'CASCADE', orphanedRowAction: 'delete' })
  @JoinColumn({ name: 'bill_of_material_id' })
  billOfMaterial: BillOfMaterial;

  @Column({ name: 'bill_of_material_id', type: 'uuid' })
  billOfMaterialId: string;

  /** 1, 2, 3… within the bill, in the order the lines were typed. */
  @Column({ name: 'line_number', type: 'integer' })
  lineNumber: number;

  @Column({ name: 'component_product_id', type: 'uuid' })
  componentProductId: string;

  // The component, a key to the catalogue (INV-21).
  @ManyToOne('Product', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'component_product_id', foreignKeyConstraintName: 'FK_bill_of_material_items_component' })
  componentProduct?: unknown;

  @Column({ type: 'decimal', precision: 10, scale: 4, transformer: numericTransformerNotNull })
  quantity: number;

  @Column({ name: 'unit_of_measure_id', type: 'uuid', nullable: true })
  unitOfMeasureId: string;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_bill_of_material_items_organization')
  organization?: TenantRef;
}
