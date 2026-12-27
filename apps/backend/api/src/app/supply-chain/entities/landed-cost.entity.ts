
import { Entity, Column } from 'typeorm';
import { LandedCostAllocationMethod } from '@virtex/shared/types';
import { BaseEntity } from '../../common/entities/base.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

@Entity('landed_costs')
export class LandedCost extends BaseEntity {
  @Column()
  name: string;

  @Column({
    type: 'enum',
    enum: LandedCostAllocationMethod,
    default: LandedCostAllocationMethod.VALUE
  })
  allocationMethod: LandedCostAllocationMethod;

  @Column({ name: 'gl_account_id', type: 'uuid', nullable: true })
  glAccountId: string;

  @Column({ default: true })
  isActive: boolean;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_landed_costs_organization')
  organization?: TenantRef;
}
