import type { Permission } from '@virtex/shared/types';
import { domainEvent } from '../../common/events/domain-event';

/**
 * A written report is ready to read — the manager's monthly report, generated in the background.
 *
 * Emitted by the AI module once the report is stored; the notifications module decides who is
 * told (those who may read it). Neither imports the other.
 */
export const AI_REPORT_READY = domainEvent<AiReportReadyEvent>('ai.report.ready');

export interface AiReportReadyEvent {
  organizationId: string;
  reportId: string;
  kind: 'MANAGER_MONTHLY' | 'CLOSE_ASSISTANT';
  /** `YYYY-MM`. */
  period: string | null;
  /** What the report is about, by id (the accounting period of a close plan). */
  sourceRunId?: string | null;
  /** Who may read it — the notice goes to those people only (see `canReadReport`). */
  audience: 'REQUESTER' | 'ORGANIZATION';
  requiredPermissions: Permission[];
  requestedByUserId: string | null;
}
