import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import { PUBLISHED_DATA_NEEDS_ATTENTION, type PublishedDataNeedsAttentionEvent } from '../../contracts/published-data/published-data.events';
import type { PublishedSubject } from '../../markets';
import { PLATFORM_PERMISSIONS } from '../../security/platform-permissions';
import { NotificationsService } from '../notifications.service';
import { platformOperatorsWith } from '../recipients';

type Matter = PublishedDataNeedsAttentionEvent['matter'];

const MATTER_KEYS: Record<Matter, { titleKey: string; bodyKey: string }> = {
  draft: { titleKey: 'notifications.published_data.draft.title', bodyKey: 'notifications.published_data.draft.body' },
  proposal: { titleKey: 'notifications.published_data.proposal.title', bodyKey: 'notifications.published_data.proposal.body' },
  in_force: { titleKey: 'notifications.published_data.in_force.title', bodyKey: 'notifications.published_data.in_force.body' },
  expiring: { titleKey: 'notifications.published_data.expiring.title', bodyKey: 'notifications.published_data.expiring.body' },
  expired: { titleKey: 'notifications.published_data.expired.title', bodyKey: 'notifications.published_data.expired.body' },
  source_changed: { titleKey: 'notifications.published_data.source_changed.title', bodyKey: 'notifications.published_data.source_changed.body' },
  source_refused: { titleKey: 'notifications.published_data.source_refused.title', bodyKey: 'notifications.published_data.source_refused.body' },
  delivery_failed: { titleKey: 'notifications.published_data.delivery_failed.title', bodyKey: 'notifications.published_data.delivery_failed.body' },
};

export const PUBLISHED_SUBJECT_KEYS: Record<PublishedSubject, string> = {
  banks: 'published_data.subject.banks',
  excise_specific: 'published_data.subject.excise_specific',
  filing_calendar: 'published_data.subject.filing_calendar',
  foreign_countries: 'published_data.subject.foreign_countries',
  holidays: 'published_data.subject.holidays',
  payroll: 'published_data.subject.payroll',
  tax_rates: 'published_data.subject.tax_rates',
  withholding: 'published_data.subject.withholding',
};

/**
 * What the platform's team has to do about the facts authorities publish. A proposal goes to whoever
 * may approve it; everything else, to whoever keeps the data. Never to who caused it.
 *
 * A failure to notify is logged and swallowed: the matter stands, and the console shows it.
 */
@Injectable()
export class PublishedDataNotificationsListener {
  private readonly logger = new Logger(PublishedDataNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnEvent(PUBLISHED_DATA_NEEDS_ATTENTION, { async: true })
  async onMatter(event: PublishedDataNeedsAttentionEvent): Promise<void> {
    try {
      const permission = event.matter === 'proposal' ? PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE : PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE;
      for (const operator of await platformOperatorsWith(this.dataSource, permission, event.actorUserId)) {
        await this.notifications.createLocalizedNotification(operator.id, matchLanguage(operator.language) ?? 'es', {
          ...MATTER_KEYS[event.matter],
          params: { subjectKey: PUBLISHED_SUBJECT_KEYS[event.subject], country: event.country, authority: event.authority, date: event.coversUntil ? `${event.coversUntil}T12:00:00.000Z` : '' },
          link: `/platform/legal-data/${event.dataset}${event.versionId ? `/versions/${event.versionId}` : ''}`,
          // About the platform, not about the company they happen to be working in.
          organizationId: null,
        });
      }
    } catch (error) {
      this.logger.error({ event: 'published_data_notice_failed', matter: event.matter, dataset: event.dataset }, (error as Error).message);
    }
  }
}
