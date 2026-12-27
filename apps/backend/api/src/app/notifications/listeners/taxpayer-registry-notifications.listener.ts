import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import type { TaxpayerSubjectType } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import {
  COUNTERPARTS_CHANGED,
  CounterpartsChangedEvent,
  REGISTRY_NEEDS_ATTENTION,
  RegistryNeedsAttentionEvent,
} from '../../contracts/taxpayer-registry/taxpayer-registry.events';
import type { TaxpayerStatus } from '../../markets';
import { PLATFORM_PERMISSIONS } from '../../security/platform-permissions';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { NotificationsService } from '../notifications.service';
import { membersWithPermission, platformOperatorsWith } from '../recipients';

type Matter = RegistryNeedsAttentionEvent['matter'];

const MATTER_KEYS: Record<Matter, { titleKey: string; bodyKey: string }> = {
  review: { titleKey: 'notifications.taxpayer_registry.review.title', bodyKey: 'notifications.taxpayer_registry.review.body' },
  review_overdue: { titleKey: 'notifications.taxpayer_registry.review_overdue.title', bodyKey: 'notifications.taxpayer_registry.review_overdue.body' },
  rejected: { titleKey: 'notifications.taxpayer_registry.rejected.title', bodyKey: 'notifications.taxpayer_registry.rejected.body' },
  failed: { titleKey: 'notifications.taxpayer_registry.failed.title', bodyKey: 'notifications.taxpayer_registry.failed.body' },
  stale: { titleKey: 'notifications.taxpayer_registry.stale.title', bodyKey: 'notifications.taxpayer_registry.stale.body' },
  activated: { titleKey: 'notifications.taxpayer_registry.activated.title', bodyKey: 'notifications.taxpayer_registry.activated.body' },
  not_collected: { titleKey: 'notifications.taxpayer_registry.not_collected.title', bodyKey: 'notifications.taxpayer_registry.not_collected.body' },
  correction: { titleKey: 'notifications.taxpayer_registry.correction.title', bodyKey: 'notifications.taxpayer_registry.correction.body' },
};

/** What asks for a decision goes to whoever may take it; everything else, to whoever sends the files. */
const DECISIONS: readonly Matter[] = ['review', 'review_overdue'];

const ONE_KEYS: Partial<Record<TaxpayerSubjectType, string>> = {
  ORGANIZATION: 'notifications.taxpayer_registry.changed.organization.title_one',
  CUSTOMER: 'notifications.taxpayer_registry.changed.customer.title_one',
  SUPPLIER: 'notifications.taxpayer_registry.changed.supplier.title_one',
};
const MANY_KEYS: Partial<Record<TaxpayerSubjectType, string>> = {
  CUSTOMER: 'notifications.taxpayer_registry.changed.customer.title_many',
  SUPPLIER: 'notifications.taxpayer_registry.changed.supplier.title_many',
};
const STATUS_KEYS: Record<TaxpayerStatus, string> = {
  ACTIVE: 'taxpayer_registry.status.active',
  SUSPENDED: 'taxpayer_registry.status.suspended',
  TEMPORARY_CLOSURE: 'taxpayer_registry.status.temporary_closure',
  DEREGISTERED: 'taxpayer_registry.status.deregistered',
  ANNULLED: 'taxpayer_registry.status.annulled',
  REJECTED: 'taxpayer_registry.status.rejected',
};

/** Names a notice spells out; past them it says how many more. */
const NAMES_SPELT = 3;

/**
 * What happens to the registry of taxpayers, told to whoever has something to do about it: the
 * platform's operators about the registry, and each company about its own records.
 *
 * A failure to notify is logged and swallowed: the version stands, and both things show on screen.
 */
@Injectable()
export class TaxpayerRegistryNotificationsListener {
  private readonly logger = new Logger(TaxpayerRegistryNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnEvent(REGISTRY_NEEDS_ATTENTION, { async: true })
  async onRegistry(event: RegistryNeedsAttentionEvent): Promise<void> {
    try {
      const permission = DECISIONS.includes(event.matter) ? PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE : PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE;
      for (const operator of await platformOperatorsWith(this.dataSource, permission, event.actorUserId)) {
        await this.notifications.createLocalizedNotification(operator.id, matchLanguage(operator.language) ?? 'es', {
          ...MATTER_KEYS[event.matter],
          params: { authority: event.authority, version: event.versionId, days: event.ageDays, source: event.source },
          link: '/masters/taxpayer-registry',
          // About the platform, not about the company they happen to be working in.
          organizationId: null,
        });
      }
    } catch (error) {
      this.logger.error({ event: 'taxpayer_registry_notice_failed', matter: event.matter, version: event.versionId }, (error as Error).message);
    }
  }

  @OnEvent(COUNTERPARTS_CHANGED, { async: true })
  async onCounterparts(event: CounterpartsChangedEvent): Promise<void> {
    try {
      const message = noticeOf(event);
      if (!message) return;
      await runAsTenantJob(this.dataSource, event.organizationId, async () => {
        for (const recipient of await membersWithPermission(this.dataSource, event.organizationId, event.permission)) {
          await this.notifications.createLocalizedNotification(recipient.id, matchLanguage(recipient.language) ?? 'es', {
            ...message,
            link: event.link,
            organizationId: event.organizationId,
          });
        }
      });
    } catch (error) {
      this.logger.error({ event: 'taxpayer_changes_notice_failed', organizationId: event.organizationId }, (error as Error).message);
    }
  }
}

function noticeOf(event: CounterpartsChangedEvent): { titleKey: string; bodyKey: string; params: Record<string, unknown> } | null {
  const { authority, changes, subjectType } = event;
  const [first] = changes;
  const one = ONE_KEYS[subjectType];
  if (!first || !one) return null;
  if (changes.length === 1) {
    const stateKey = (status: TaxpayerStatus | null) => (status ? STATUS_KEYS[status] : 'taxpayer_registry.status.not_listed');
    return { titleKey: one, bodyKey: 'notifications.taxpayer_registry.changed.body_one', params: { authority, name: first.name, fromKey: stateKey(first.from), toKey: stateKey(first.to) } };
  }
  const names = changes.slice(0, NAMES_SPELT).map((change) => change.name).join(', ');
  const others = changes.length - NAMES_SPELT;
  return {
    titleKey: MANY_KEYS[subjectType] ?? one,
    bodyKey: others > 0 ? 'notifications.taxpayer_registry.changed.body_many' : 'notifications.taxpayer_registry.changed.body_few',
    params: { authority, count: changes.length, names, others },
  };
}
