import { Check, Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/** The bounds each setting is held to, here, in the DTO and in the table. */
export const OFFLINE_POLICY_LIMITS = {
  leaseHours: { min: 1, max: 168 },
  consumerReserve: { min: 0, max: 1000 },
  taxpayerReserve: { min: 0, max: 500 },
  paperReserve: { min: 0, max: 500 },
} as const;

/**
 * What the company decided about selling without the server (R-05). A company with no row has the
 * defaults of the columns: its tills keep pre-printed numbers and sign nothing. Migration
 * `PosOfflineSigning1790133300000` explains the table.
 */
@Entity({ name: 'pos_offline_policies' })
@Check('CHK_pos_offline_policies_lease', `"lease_hours" BETWEEN 1 AND 168`)
@Check(
  'CHK_pos_offline_policies_reserves',
  `"consumer_reserve" BETWEEN 0 AND 1000 AND "taxpayer_reserve" BETWEEN 0 AND 500 AND "paper_reserve" BETWEEN 0 AND 500`,
)
export class PosOfflinePolicy {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_pos_offline_policies' })
  organizationId: string;

  @TenantOwned('FK_pos_offline_policies_organization')
  organization?: TenantRef;

  /** Authorised tills may sign electronic documents while they cannot reach the server. */
  @Column({ name: 'signing_enabled', type: 'boolean', default: false })
  signingEnabled: boolean;

  /**
   * How long a till may sign after it last reached the server. The DGII gives 72 hours to send
   * what was issued without connectivity, from when it is recovered; a till that has been away
   * longer than the company accepts goes back to pre-printed numbers.
   */
  @Column({ name: 'lease_hours', type: 'smallint', default: 72 })
  leaseHours: number;

  /** Electronic numbers for consumers, by authorised till (DO: E32). */
  @Column({ name: 'consumer_reserve', type: 'smallint', default: 100 })
  consumerReserve: number;

  /** Electronic numbers for buyers who claim the tax, by authorised till (DO: E31). */
  @Column({ name: 'taxpayer_reserve', type: 'smallint', default: 20 })
  taxpayerReserve: number;

  /** Pre-printed numbers, by till (DO: B02). */
  @Column({ name: 'paper_reserve', type: 'smallint', default: 20 })
  paperReserve: number;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
