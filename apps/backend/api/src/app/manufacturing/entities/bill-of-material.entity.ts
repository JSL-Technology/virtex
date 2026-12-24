
import { Entity, Column, OneToMany, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { BillOfMaterialItem } from './bill-of-material-item.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

@Entity('bill_of_materials')
export class BillOfMaterial extends BaseEntity {
  @Column()
  name: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  // The product it makes, a key to the catalogue (INV-21).
  @ManyToOne('Product', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'FK_bill_of_materials_product' })
  product?: unknown;

  @Column({ default: '1.0' })
  version: string;

  @Column({ default: true })
  isActive: boolean;

  @OneToMany(() => BillOfMaterialItem, (item) => item.billOfMaterial, { cascade: true })
  items: BillOfMaterialItem[];

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_bill_of_materials_organization')
  organization?: TenantRef;
}
