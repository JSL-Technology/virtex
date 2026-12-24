import type { DataSource } from 'typeorm';
import { auditTrailFor } from '../../audit/contracts/audit-trail.testing';
import { workflowEngineFor } from '../../workflow-engine/contracts/workflow-engine.testing';
import { ApprovalHandlerRegistry } from '../approval-handler.registry';
import { ApprovalPolicyStep } from '../entities/approval-policy-step.entity';
import { ApprovalPolicy, DocumentTypeForApproval } from '../entities/approval-policy.entity';
import { ApprovalRequest } from '../entities/approval-request.entity';
import { WorkflowsService } from '../workflows.service';

/** Who approves in a test: somebody of the role the policy names. */
export interface TestApprover {
  userId: string;
  organizationId: string;
  roleIds: string[];
}

export interface TestApprovals {
  workflows: WorkflowsService;
  /** Where the module under test registers what an approval does to its document. */
  handlers: ApprovalHandlerRegistry;
  requestOf(documentId: string): Promise<ApprovalRequest>;
  approve(documentId: string, approver: TestApprover): Promise<unknown>;
}

/**
 * The real approval engine over a test database, with one policy: a document of `documentType` from
 * `minAmount` up waits for somebody of `roleId`. For the integration tests of the modules whose
 * documents need approving; a stand-in that always said yes would hide who may approve what.
 */
export async function approvalsFor(
  dataSource: DataSource,
  policy: { organizationId: string; documentType: `${DocumentTypeForApproval}`; minAmount: number; roleId: string },
): Promise<TestApprovals> {
  const { id: policyId } = await dataSource.manager.save(
    dataSource.manager.create(ApprovalPolicy, {
      organizationId: policy.organizationId,
      name: 'Aprobación',
      documentType: policy.documentType as DocumentTypeForApproval,
    }),
  );
  await dataSource.manager.save(dataSource.manager.create(ApprovalPolicyStep, { policyId, order: 1, minAmount: policy.minAmount, roleId: policy.roleId }));
  const handlers = new ApprovalHandlerRegistry();
  const requests = dataSource.getRepository(ApprovalRequest);
  const { engine, definitions } = workflowEngineFor(dataSource);
  const workflows = new WorkflowsService(
    dataSource.getRepository(ApprovalPolicy),
    requests,
    handlers,
    auditTrailFor(dataSource),
    dataSource,
    engine,
    definitions,
  );
  const requestOf = (documentId: string) => requests.findOneByOrFail({ documentId });
  return {
    workflows,
    handlers,
    requestOf,
    approve: async (documentId, approver) => workflows.approve((await requestOf(documentId)).id, approver),
  };
}
