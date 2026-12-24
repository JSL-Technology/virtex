import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import { COMPANY_NOTICE, type CompanyNotice, PERSONAL_NOTICE, type PersonalNotice, PLATFORM_NOTICE, type PlatformNotice } from '../../contracts/notices/notices.events';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { NotificationsService } from '../notifications.service';
import { membersWithPermission, platformOperatorsWith, type Recipient } from '../recipients';

/**
 * Delivers what the modules have to tell somebody, in each reader's language.
 *
 * A failure to notify is logged and swallowed: what happened stands, and its own screen shows it.
 */
@Injectable()
export class NoticesListener {
  private readonly logger = new Logger(NoticesListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnEvent(PLATFORM_NOTICE, { async: true })
  async onPlatform(notice: PlatformNotice): Promise<void> {
    await this.logged(notice.titleKey, async () => {
      // About the platform, not about the company they happen to be working in.
      await this.tell(await platformOperatorsWith(this.dataSource, notice.permission, notice.actorUserId ?? null), notice, null);
    });
  }

  @OnEvent(COMPANY_NOTICE, { async: true })
  async onCompany(notice: CompanyNotice): Promise<void> {
    await this.logged(notice.titleKey, () =>
      runAsTenantJob(this.dataSource, notice.organizationId, async () => {
        await this.tell(await membersWithPermission(this.dataSource, notice.organizationId, notice.permission, notice.actorUserId ?? null), notice, notice.organizationId);
      }),
    );
  }

  @OnEvent(PERSONAL_NOTICE, { async: true })
  async onPerson(notice: PersonalNotice): Promise<void> {
    if (notice.userId === notice.actorUserId) return;
    await this.logged(notice.titleKey, async () => {
      const people: Recipient[] = await this.dataSource.query(`SELECT id, preferred_language AS language FROM users WHERE id = $1 AND status = 'ACTIVE'`, [notice.userId]);
      const tell = () => this.tell(people, notice, notice.organizationId);
      await (notice.organizationId ? runAsTenantJob(this.dataSource, notice.organizationId, tell) : tell());
    });
  }

  private async tell(people: readonly Recipient[], notice: Pick<PlatformNotice, 'titleKey' | 'bodyKey' | 'params' | 'link' | 'byEmail'>, organizationId: string | null): Promise<void> {
    const { titleKey, bodyKey, params, link, byEmail } = notice;
    for (const person of people) {
      await this.notifications.createLocalizedNotification(person.id, matchLanguage(person.language) ?? 'es', { titleKey, bodyKey, params: { ...params }, link, organizationId, byEmail });
    }
  }

  private async logged(titleKey: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error({ event: 'notice_failed', titleKey }, (error as Error).message);
    }
  }
}
