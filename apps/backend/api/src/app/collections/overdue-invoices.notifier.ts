import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { matchLanguage } from '@virtex/shared/types';
import { DataSource } from 'typeorm';
import { addDaysIso } from '../common/dates';
import { RECEIVABLES } from '../invoices/contracts/receivables.contract';
import { amountFormatterFor } from '../notifications/contracts/amount-format';
import { MemberNotices } from '../notifications/contracts/member-notices.contract';
import { findOrganizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { holdsAll, loadMembersAccess } from '../roles/contracts/member-access.contract';
import type { OwedTotal } from '../shared/database/owed-documents';
import { fiscalDate } from '../shared/fiscal-clock';
import { PERMISSIONS } from '../shared/permissions';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { forEachTenant } from '../shared/tenancy/tenant-job';

const TITLE_KEY = 'notifications.overdue_invoices.title';
/** How far back a first digest looks, so a company does not get its whole history at once. */
const FIRST_LOOKBACK_DAYS = 7;

/**
 * Overdue invoices in the bell (QA R3-M09: «facturas vencidas» never reached anyone).
 *
 * Once a day, per company, the people who follow receivables get one notice when invoices have
 * fallen due since the previous one: how many and for how much, and what is overdue in all. A day
 * with nothing newly overdue sends nothing — a notice that repeats the same total every morning
 * stops being read. The claim is per company and calendar day, so two replicas send it once.
 *
 * It says what the reader's own worklist says: the same documents, in the same currency, and only
 * of the branches they are limited to. It used to count without debit notes, and told a person of
 * one branch the figures of the whole company (audit 2026-12-27, FU-07).
 */
@Injectable()
export class OverdueInvoicesNotifier {
  private readonly logger = new Logger(OverdueInvoicesNotifier.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly notices: MemberNotices,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  // 12:15 UTC: the morning in the Americas, where the receivables teams that read it work.
  @Cron('15 12 * * *', { name: 'overdue-invoices-digest' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await forEachTenant(this.dataSource, async (organizationId) => {
      const today = await organizationToday(this.dataSource.manager, organizationId);
      await this.schedulerLock
        .runOnce('overdue-invoices-digest', `${organizationId}:${today}`, async () => {
          await this.notify(organizationId, today);
        })
        .catch((error) => this.logger.error(`Overdue digest failed for ${organizationId}: ${(error as Error).message}`));
    });
  }

  /** Send the company's digest for `today`. Returns how many people received it. */
  async notify(organizationId: string, today: string): Promise<number> {
    const manager = this.dataSource.manager;
    const members = await loadMembersAccess(manager, organizationId);
    const readers = members.filter((member) => holdsAll(member, [PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW]));
    if (readers.length === 0) return 0;

    const since = await this.newSince(organizationId, today);
    const currency = await findOrganizationBaseCurrency(manager, organizationId);
    const format = await amountFormatterFor(manager, organizationId);
    // Most people see the whole company, or the same branches: each set is read once.
    const figures = new Map<string, Promise<{ fresh: OwedTotal; all: OwedTotal }>>();
    let told = 0;
    for (const { userId, language, branches } of readers) {
      const key = branches ? [...branches].sort().join() : '*';
      if (!figures.has(key)) {
        const overdue = { organizationId, currency, branches, overdueOn: today };
        figures.set(
          key,
          RECEIVABLES.total(manager, { ...overdue, dueFrom: since }).then(async (fresh) => ({
            fresh,
            all: await RECEIVABLES.total(manager, overdue),
          })),
        );
      }
      const { fresh, all } = await (figures.get(key) as Promise<{ fresh: OwedTotal; all: OwedTotal }>);
      if (fresh.count === 0) continue;
      const reader = matchLanguage(language) ?? 'es';
      await this.notices.createLocalizedNotification(userId, reader, {
        titleKey: TITLE_KEY,
        bodyKey: 'notifications.overdue_invoices.body',
        params: {
          count: fresh.count,
          amount: format(fresh.amount, reader, currency),
          totalCount: all.count,
          totalAmount: format(all.amount, reader, currency),
        },
        destination: { type: 'collections' },
        organizationId,
      });
      told += 1;
    }
    return told;
  }

  /** The first due day the previous digest did not cover: the day it was sent, on the company's calendar. */
  private async newSince(organizationId: string, today: string): Promise<string> {
    const last = await this.notices.lastSentAt(organizationId, TITLE_KEY);
    if (!last) return addDaysIso(today, -FIRST_LOOKBACK_DAYS);
    return fiscalDate(await organizationTimeZoneOf(this.dataSource.manager, organizationId), last);
  }
}
