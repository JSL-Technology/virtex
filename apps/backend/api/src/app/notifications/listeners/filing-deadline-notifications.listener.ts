import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import { FILING_DEADLINES_NEAR, type FilingDeadlinesNearEvent } from '../../contracts/filing-deadlines/filing-deadlines.events';
import { PERMISSIONS } from '../../shared/permissions';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { NotificationsService } from '../notifications.service';
import { membersWithPermission } from '../recipients';

type When = 'overdue' | 'today' | 'tomorrow' | 'soon';

const TITLE_KEYS: Record<When, { one: string; many: string }> = {
  overdue: { one: 'notifications.filing_deadlines.overdue.title_one', many: 'notifications.filing_deadlines.overdue.title_many' },
  today: { one: 'notifications.filing_deadlines.today.title_one', many: 'notifications.filing_deadlines.today.title_many' },
  tomorrow: { one: 'notifications.filing_deadlines.tomorrow.title_one', many: 'notifications.filing_deadlines.tomorrow.title_many' },
  soon: { one: 'notifications.filing_deadlines.soon.title_one', many: 'notifications.filing_deadlines.soon.title_many' },
};

const whenOf = (daysLeft: number): When => (daysLeft < 0 ? 'overdue' : daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : 'soon');

/**
 * A company's returns that are about to fall due, to whoever may say they were filed: in the bell
 * and by e-mail, because a deadline does not wait for somebody to open the product.
 */
@Injectable()
export class FilingDeadlineNotificationsListener {
  private readonly logger = new Logger(FilingDeadlineNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnEvent(FILING_DEADLINES_NEAR, { async: true })
  async onDeadlines({ organizationId, dueOn, daysLeft, deadlines }: FilingDeadlinesNearEvent): Promise<void> {
    try {
      const [first] = deadlines;
      if (!first) return;
      const title = TITLE_KEYS[whenOf(daysLeft)];
      await runAsTenantJob(this.dataSource, organizationId, async () => {
        const [company]: Array<{ name: string }> = await this.dataSource.query(`SELECT coalesce(commercial_name, legal_name) AS name FROM organizations WHERE id = $1`, [organizationId]);
        for (const person of await membersWithPermission(this.dataSource, organizationId, PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)) {
          await this.notifications.createLocalizedNotification(person.id, matchLanguage(person.language) ?? 'es', {
            titleKey: deadlines.length === 1 ? title.one : title.many,
            bodyKey: 'notifications.filing_deadlines.body',
            params: {
              name: first.name,
              count: deadlines.length,
              company: company?.name ?? '',
              // Midday: a date, whatever the reader's time zone.
              date: `${dueOn}T12:00:00.000Z`,
              list: deadlines.map((deadline) => `${deadline.name} (${deadline.period})`).join('; '),
            },
            link: '/accounting/fiscal-returns',
            organizationId,
            byEmail: true,
          });
        }
      });
    } catch (error) {
      this.logger.error({ event: 'filing_deadline_notice_failed', organizationId, dueOn }, (error as Error).message);
    }
  }
}
