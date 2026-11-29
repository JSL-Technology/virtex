import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Cell } from './cell.entity';
import { SubscriberOrganization } from './subscriber-organization.entity';

export enum TenantStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  /** Frozen while its companies are copied to another cell. */
  MOVING = 'MOVING',
  /** Holds no company any more; kept for its history. */
  CLOSED = 'CLOSED',
}

/**
 * Where a customer's data lives and how it is isolated: the cell (and with it the region and the
 * tier) and the residency it is held to (ADR-0005, ADR-0011). Every legal entity is in exactly one.
 *
 * Rows are NOT isolated by tenant: the row-level policies isolate each legal entity, which is finer,
 * so two tenants are isolated from each other by construction.
 */
@Entity({ name: 'tenants', schema: 'control_plane' })
@Index('IDX_control_plane_tenants_organization', ['subscriberOrganizationId'])
@Check('CHK_control_plane_tenants_status', `"status" IN ('ACTIVE', 'SUSPENDED', 'MOVING', 'CLOSED')`)
@Check('CHK_control_plane_tenants_residency', `"residency_country" IS NULL OR "residency_country" ~ '^[A-Z]{2}$'`)
export class Tenant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'subscriber_organization_id', type: 'uuid' })
  subscriberOrganizationId: string;

  @ManyToOne(() => SubscriberOrganization, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'subscriber_organization_id', foreignKeyConstraintName: 'FK_control_plane_tenants_organization' })
  subscriberOrganization?: SubscriberOrganization;

  @Column({ name: 'cell_code', type: 'varchar', length: 40 })
  cellCode: string;

  @ManyToOne(() => Cell, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'cell_code', referencedColumnName: 'code', foreignKeyConstraintName: 'FK_control_plane_tenants_cell' })
  cell?: Cell;

  /** ISO 3166-1 alpha-2 of the country its data must stay in, when a contract or a law says so. */
  @Column({ name: 'residency_country', type: 'char', length: 2, nullable: true })
  residencyCountry: string | null;

  @Column({ type: 'varchar', length: 12, default: TenantStatus.ACTIVE })
  status: TenantStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
