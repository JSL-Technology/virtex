
import { Entity, Column } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';

@Entity('work_centers')
export class WorkCenter extends BaseEntity {
  @Column()
  name: string;

  @Column({ nullable: true })
  description: string;

  // Read back as numbers, not the driver's strings (audit 2026-11-07, INV-21).
  @Column({ name: 'capacity_per_hour', type: 'decimal', precision: 10, scale: 2, default: 0, transformer: numericTransformerNotNull })
  capacityPerHour: number;

  @Column({ name: 'hourly_rate', type: 'decimal', precision: 10, scale: 2, default: 0, transformer: numericTransformerNotNull })
  hourlyRate: number;

  @Column({ default: true })
  isActive: boolean;

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_work_centers_organization')
  organization?: TenantRef;
}
