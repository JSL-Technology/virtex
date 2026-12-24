import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { GivenToCompany } from '../../contracts/published-data/company-data.contract';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/** What one company was given of a dataset it keeps a copy of. */
@Entity({ name: 'published_data_deliveries' })
export class PublishedDataDelivery {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_published_data_deliveries' })
  organizationId: string;

  /** Erased with its tenant. */
  @TenantOwned('FK_published_data_deliveries_organization')
  organization?: TenantRef;

  @PrimaryColumn({ type: 'varchar', length: 64, primaryKeyConstraintName: 'PK_published_data_deliveries' })
  dataset: string;

  /** The revision it is up to date with. */
  @Column({ type: 'int' })
  revision: number;

  /** What it was given, so what it took out is not given back and what it changed is not undone. */
  @Column({ type: 'jsonb' })
  given: GivenToCompany;

  @Column({ name: 'delivered_at', type: 'timestamptz' })
  deliveredAt: Date;
}
