import { Injectable, Logger } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { DataSource } from 'typeorm';
import { LanguageCode, composeKey, matchLanguage } from '@virtex/shared/types';
import type { ApprovalDecidedEvent, ApprovalRequestedEvent } from '../../contracts/business-events/approval.events';
import { BUSINESS_EVENTS } from '../../contracts/business-events/business-events.contract';
import { approvalDocument } from '../../contracts/approvals/approval-documents';
import { NotificationsService } from '../notifications.service';
import { CompanyMember, loadMembers, membersWithPermission, membersWithRole } from '../../roles/contracts/member-access.contract';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { amountFormatterFor } from '../contracts/amount-format';

/**
 * Approvals in the bell (QA B-02: «la campana no muestra ninguna notificación pese a los eventos»).
 *
 * - A request reaches the members of the role that decides its open step — on submission and
 *   again at every escalation — except whoever raised it, who may not approve it anyway.
 * - The decision reaches whoever raised it, unless they decided it themselves.
 *
 * The events are published after the commit by whoever owned the transaction, so the request is
 * in the database by then and a rolled-back one is never announced. A failure to notify is logged
 * and swallowed — the approval itself happened.
 */
@Injectable()
export class ApprovalNotificationsListener {
  private readonly logger = new Logger(ApprovalNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnDomainEvent(BUSINESS_EVENTS.APPROVAL_REQUESTED)
  async onRequested(event: ApprovalRequestedEvent): Promise<void> {
    try {
      // Its own tenant context: the event is published after the request's commit, often after
      // its connection was given back — reading through that one failed «Query runner already
      // released» and the approvers were never told (QA R3-M09).
      await runAsTenantJob(this.dataSource, event.organizationId, () => this.announceRequest(event));
    } catch (error) {
      this.logger.warn(
        { event: 'approval_notice_failed', requestId: event.requestId },
        `Approval request recorded but its approvers could not be notified: ${(error as Error).message}`,
      );
    }
  }

  private async announceRequest(event: ApprovalRequestedEvent): Promise<void> {
    const recipients = event.roleId
      ? await membersWithRole(this.dataSource, event.organizationId, event.roleId, event.requestedByUserId)
      : event.permission
        ? await membersWithPermission(this.dataSource, event.organizationId, event.permission, event.requestedByUserId)
        : [];
    const format = await amountFormatterFor(this.dataSource.manager, event.organizationId);
    for (const recipient of recipients) {
      const language = this.languageOf(recipient);
      await this.notifications.createLocalizedNotification(recipient.id, language, {
        titleKey: 'notifications.approval.requested.title',
        bodyKey: event.reference
          ? 'notifications.approval.requested.body_reference'
          : 'notifications.approval.requested.body_step',
        params: {
          documentKey: documentKey(event.documentType),
          amount: format(event.amount, language, event.currencyCode),
          ...(event.reference ? { reference: event.reference } : { step: event.stepOrder ?? 1 }),
        },
        destination: { type: 'approval_request', id: event.requestId },
        organizationId: event.organizationId,
      });
    }
  }

  @OnDomainEvent(BUSINESS_EVENTS.APPROVAL_DECIDED)
  async onDecided(event: ApprovalDecidedEvent): Promise<void> {
    if (!event.requestedByUserId || event.requestedByUserId === event.actorUserId) return;
    const requesterId = event.requestedByUserId;
    try {
      await runAsTenantJob(this.dataSource, event.organizationId, () => this.announceDecision(event, requesterId));
    } catch (error) {
      this.logger.warn(
        { event: 'approval_decision_notice_failed', requestId: event.requestId },
        `Approval decided but the requester could not be notified: ${(error as Error).message}`,
      );
    }
  }

  private async announceDecision(event: ApprovalDecidedEvent, requesterId: string): Promise<void> {
    const [recipient] = await loadMembers(this.dataSource, event.organizationId, { ids: [requesterId] });
    if (!recipient) return;
    const approved = event.decision === 'APPROVED';
    await this.notifications.createLocalizedNotification(recipient.id, this.languageOf(recipient), {
      titleKey: approved ? 'notifications.approval.approved.title' : 'notifications.approval.rejected.title',
      bodyKey: approved
        ? event.reference
          ? 'notifications.approval.approved.body_reference'
          : 'notifications.approval.approved.body'
        : event.reference
          ? 'notifications.approval.rejected.body_reference'
          : 'notifications.approval.rejected.body',
      params: {
        documentKey: documentKey(event.documentType),
        reason: event.reason ?? '',
        ...(event.reference ? { reference: event.reference } : {}),
      },
      destination: approvalDocument(event.documentType, event.documentId),
      organizationId: event.organizationId,
    });
  }

  private languageOf(recipient: CompanyMember): LanguageCode {
    return matchLanguage(recipient.language) ?? 'es';
  }
}

function documentKey(documentType: string): string {
  return composeKey('notifications.document_type', documentType);
}
