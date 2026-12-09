import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity/user.entity';
import { SubscriberOrganization } from './subscriber-organization.entity';

/**
 * What a person may do with the CONTRACT: owners and administrators manage members, products and
 * tenants; billing manages payment (docs/arquitectura/02 §5).
 *
 * It is not access to any company's data. Entering a company is `user_organizations`, and acting in
 * it is the roles held there: being an owner of the organization reads no company's books.
 */
export enum OrganizationMemberRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  BILLING = 'BILLING',
  MEMBER = 'MEMBER',
}

@Entity({ name: 'organization_members', schema: 'control_plane' })
@Index('IDX_control_plane_organization_members_user', ['userId'])
@Check('CHK_control_plane_organization_members_role', `"role" IN ('OWNER', 'ADMIN', 'BILLING', 'MEMBER')`)
export class OrganizationMember {
  @PrimaryColumn({ name: 'subscriber_organization_id', type: 'uuid' })
  subscriberOrganizationId: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => SubscriberOrganization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'subscriber_organization_id', foreignKeyConstraintName: 'FK_control_plane_organization_members_organization' })
  subscriberOrganization?: SubscriberOrganization;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_control_plane_organization_members_user' })
  user?: User;

  @Column({ type: 'varchar', length: 12 })
  role: OrganizationMemberRole;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
