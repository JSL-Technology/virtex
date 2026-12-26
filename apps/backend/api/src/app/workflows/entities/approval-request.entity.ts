import { NotAudited } from '../../audit/audited.decorator';
import { Column, Entity, Index, PrimaryGeneratedColumn, JoinColumn, ManyToOne } from 'typeorm';
import { DocumentTypeForApproval } from './approval-policy.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import type { WorkflowInstance } from '../../workflow-engine/contracts/managed-process';

export enum ApprovalStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

@NotAudited("the workflow's own trail: each step records who decided and when")
@Entity({ name: 'approval_requests' })
// Every read of this table is "the requests of this tenant", and there was no index at all.
@Index('IDX_approval_requests_org_status', ['organizationId', 'status'])
@Index('IDX_approval_requests_document', ['organizationId', 'documentType', 'documentId'])
// Asked on every reading, and empty except after the previous version wrote (see `instanceId`).
@Index('IDX_approval_requests_without_run', ['organizationId'], { where: '"instance_id" IS NULL' })
export class ApprovalRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'documentId', type: 'uuid' })
  documentId: string;

  @Column({ name: 'documentType' })
  documentType: string;

  @Column({ type: 'enum', enum: ApprovalStatus })
  status: ApprovalStatus;

  @Column({ name: 'policyId', type: 'uuid' })
  policyId: string;

  /**
   * The run of the policy on the workflow engine: its path, the step it waits on and every decision
   * taken. This row keeps what the engine does not know —which document was submitted and how it
   * ended— and nothing it does.
   *
   * Null only on what the previous version of the product wrote: a request it raised, or one whose
   * step it decided. `WorkflowsService.adopt` gives it a run before anyone reads it. The next version
   * makes it NOT NULL (tools/db/awaiting-removal.json).
   */
  @Index('UQ_approval_requests_instance', { unique: true })
  @Column({ name: 'instance_id', type: 'uuid', nullable: true })
  instanceId: string | null;

  // NO ACTION, so that erasing a tenant may delete both rows in either order. One run per request is
  // the unique index above: a one-to-one would add a second, with a name of TypeORM's making.
  @ManyToOne('WorkflowInstance', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'instance_id', foreignKeyConstraintName: 'FK_approval_requests_instance' })
  instance?: WorkflowInstance;

  /**
   * The step now open, or the last one decided. The run is what says it: the column is a copy for the
   * previous version, which decides on it. Dropped with the next one.
   */
  @Column({ name: 'currentStep', type: 'int' })
  currentStep: number | null;

  /**
   * Who asked for the approval.
   *
   * Without it there is no segregation of duties, and the entity did not have it. A user holding
   * the step's role could compose an entry and approve their own entry — which is the single
   * control an approval chain exists to provide, and the product had a chain that could not provide
   * it. The run refuses this person at every step (`excludeStarter`).
   */
  @Column({ name: 'requested_by_user_id', type: 'uuid', nullable: true })
  requestedByUserId: string | null;

  /** What the document was worth when it was submitted, which is what selected the steps. */
  @Column('decimal', { name: 'amount', precision: 18, scale: 2, default: 0 })
  amount: number;

  /** Set on the FINAL approval only; the per-step record is the run's (`WorkflowsService.historyFor`). */
  @Column({ name: 'approvedByUserId', type: 'uuid', nullable: true })
  approvedByUserId?: string;

  @Column({ name: 'approvedAt', type: 'timestamp with time zone', nullable: true })
  approvedAt?: Date;

  @Column({ name: 'rejected_by_user_id', type: 'uuid', nullable: true })
  rejectedByUserId: string | null;

  @Column({ name: 'rejected_at', type: 'timestamp with time zone', nullable: true })
  rejectedAt: Date | null;

  @Column({ name: 'rejectionReason', nullable: true })
  rejectionReason?: string;

  /** Convenience for callers that switch on the document type. */
  get typedDocumentType(): DocumentTypeForApproval {
    return this.documentType as DocumentTypeForApproval;
  }

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_approval_requests_organization')
  organization?: TenantRef;
}
