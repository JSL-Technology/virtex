
import { Entity, PrimaryGeneratedColumn, Column, OneToMany } from 'typeorm';
import { DocumentTypeForApproval } from '@virtex/shared/types';
import { ApprovalPolicyStep } from './approval-policy-step.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

@Entity({ name: 'approval_policies' })
export class ApprovalPolicy {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column()
  name: string;

  @Column({ type: 'enum', enum: DocumentTypeForApproval })
  documentType: DocumentTypeForApproval;

  @OneToMany(() => ApprovalPolicyStep, (step) => step.policy, { cascade: true })
  steps: ApprovalPolicyStep[];

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_approval_policies_organization')
  organization?: TenantRef;
}