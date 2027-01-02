import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import type { PaymentScheduleLine } from '@virtex/shared/types';
import { nextDueDateOf } from '../shared/statements/open-installments';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { matchLanguage } from '@virtex/shared/types';
import { PERMISSIONS } from '../shared/permissions';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { NotificationsService } from './notifications.service';
import { membersWithPermission } from './recipients';
import { amountFormatterFor } from './amount-format';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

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
 */
@Injectable()
export class OverdueInvoicesNotifier {
  private readonly logger = new Logger(OverdueInvoicesNotifier.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly notifications: NotificationsService,
    private readonly schedulerLock: SchedulerLockService,
  ) {}

  // 12:15 UTC: the morning in the Americas, where the receivables teams that read it work.
  @Cron('15 12 * * *', { name: 'overdue-invoices-digest' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await this.db.forEachTenant(async (organizationId) => {
      const today = await organizationToday(this.db.manager, organizationId);
      await this.schedulerLock
        .runOnce('overdue-invoices-digest', `${organizationId}:${today}`, async () => {
          await this.notify(organizationId, today);
        })
        .catch((error) => this.logger.error(`Overdue digest failed for ${organizationId}: ${(error as Error).message}`));
    });
  }

  /** Send the company's digest for `today`. Returns how many people received it. */
  async notify(organizationId: string, today: string): Promise<number> {
    // The company's last digest, by its date alone: the notices themselves are each recipient's
    // and this job, which acts for the company and for no person, may not read them (AUDIT-008).
    // The function answers for the company of the unit of work, this one, and refuses outside one.
    const [last] = await this.db.query(`SELECT public.notification_last_sent($1) AS since`, [TITLE_KEY]);
    const since: string =
      last?.since ? toIso(last.since) : shiftDays(today, -FIRST_LOOKBACK_DAYS);

    // Overdue from the earliest installment still owed (ARQ-11), which only the schedule can say:
    // the SQL compared the LAST due date, so an invoice whose first half was a month late was not
    // in the digest until its second half fell due. The open invoices are read and placed in code,
    // with the same rule the ageing and collections use.
    const open: Array<{
      dueDate: string;
      issueDate: string;
      paymentSchedule: PaymentScheduleLine[] | null;
      balance: string;
      baseBalance: string;
      currency: string | null;
    }> = await this.db.query(
      `SELECT i."dueDate"::text AS "dueDate", i."issueDate"::text AS "issueDate",
              i.payment_schedule AS "paymentSchedule", i.balance::text AS balance,
              (${BASE_BALANCE})::text AS "baseBalance",
              (SELECT s.base_currency FROM organization_settings s WHERE s.organization_id = $1) AS currency
         FROM invoices i
        WHERE i.organization_id = $1
          AND i.status IN ('Pending', 'Partially Paid')
          AND i.type = 'INVOICE'
          AND i.balance > 0
          AND i."issueDate" < $2::date`,
      [organizationId, today],
    );
    const row = { newCount: 0, newAmount: 0, totalCount: 0, totalAmount: 0, currency: open[0]?.currency ?? null };
    for (const invoice of open) {
      const due = nextDueDateOf(invoice);
      if (due >= today) continue;
      row.totalCount += 1;
      row.totalAmount += Number(invoice.baseBalance);
      // New since the last digest: the installment fell due on or after it.
      if (due >= since) {
        row.newCount += 1;
        row.newAmount += Number(invoice.baseBalance);
      }
    }
    if (row.newCount === 0) return 0;

    const recipients = await membersWithPermission(this.db, organizationId, PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW);
    const format = await amountFormatterFor(this.db.manager, organizationId);
    for (const recipient of recipients) {
      const language = matchLanguage(recipient.language) ?? 'es';
      await this.notifications.createLocalizedNotification(recipient.id, language, {
        titleKey: TITLE_KEY,
        bodyKey: 'notifications.overdue_invoices.body',
        params: {
          count: row.newCount,
          amount: format(Number(row.newAmount), language, row.currency),
          totalCount: row.totalCount,
          totalAmount: format(Number(row.totalAmount), language, row.currency),
        },
        link: '/collections',
        organizationId,
      });
    }
    return recipients.length;
  }
}

/** The open balance in the books' currency: the invoice's own rate, as its total was converted. */
const BASE_BALANCE = `CASE WHEN i.total > 0 AND i.total_in_base_currency IS NOT NULL
  THEN i.balance * i.total_in_base_currency / i.total ELSE i.balance END`;

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function shiftDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
