import { Check, Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { SubscriberOrganizationStatus } from '../../shared/tenancy/placement';

// The states the control plane keeps, declared with the rule that reads them (shared/tenancy/placement).
export { SubscriberOrganizationStatus };

/**
 * The customer: the company or group that contracts VIRTEX (ADR-0005). Not `organizations`, which
 * is the legal entity that trades — see docs/arquitectura/glosario.md.
 */
@Entity({ name: 'subscriber_organizations', schema: 'control_plane' })
@Check('CHK_control_plane_subscriber_organizations_status', `"status" IN ('ACTIVE', 'SUSPENDED', 'CLOSED')`)
export class SubscriberOrganization {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 12, default: SubscriberOrganizationStatus.ACTIVE })
  status: SubscriberOrganizationStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
