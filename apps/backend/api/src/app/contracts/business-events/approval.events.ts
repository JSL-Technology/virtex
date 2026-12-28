import type { Permission } from '@virtex/shared/types';
import type { BusinessEvent } from './business-events.contract';

/**
 * A document waits for somebody's approval (QA B-02: an approver learned of a request by opening the
 * inbox), on submission and again at every step that opens.
 */
export interface ApprovalRequestedEvent extends BusinessEvent {
  requestId: string;
  documentType: string;
  documentId: string;
  amount: number;
  currencyCode?: string | null;
  /** The document's own number, when it has one (`OC-2026-000012`). */
  reference?: string | null;
  /** Who decides: the members of a role (a workflow step) … */
  roleId?: string | null;
  /** … or everybody holding a permission (procurement's single approval). */
  permission?: Permission | null;
  /** The step now open, in a multi-step policy. */
  stepOrder?: number | null;
  /** Who raised it, and so may not approve it. */
  requestedByUserId: string | null;
}

/** The request was decided: whoever raised it learns how it ended. */
export interface ApprovalDecidedEvent extends BusinessEvent {
  requestId: string;
  documentType: string;
  documentId: string;
  decision: 'APPROVED' | 'REJECTED';
  requestedByUserId: string | null;
  reason?: string | null;
  reference?: string | null;
}
