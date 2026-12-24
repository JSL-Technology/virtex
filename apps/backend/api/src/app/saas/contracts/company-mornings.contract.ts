import type { DataSource } from 'typeorm';
import { fiscalDate, localHour, organizationTimeZone } from '../../shared/fiscal-clock';
import { inService } from './entitlements.contract';

/** A company whose turn it is, with its own date. */
export interface CompanyDue {
  readonly organizationId: string;
  readonly today: string;
}

/**
 * The companies in service whose own clock has passed `hour` and whose run of `job` for their date
 * has not happened (`scheduled_job_runs`, keyed `company:date`).
 *
 * For what is told to people once a day in their morning: a single time in UTC is the morning of
 * one part of the world and the night of another, so such a job runs every hour and acts for the
 * companies this returns. Two queries, rather than a transaction per company and hour.
 */
export async function companiesDueAt(dataSource: DataSource, job: string, hour: number, at: Date): Promise<CompanyDue[]> {
  const organizations: Array<{
    id: string;
    country: string | null;
    timezone: string | null;
    subscription_status: string | null;
    grace_period_end: Date | null;
  }> = await dataSource.query(`SELECT id, country, timezone, subscription_status, grace_period_end FROM organizations`);
  const ready = organizations
    .filter((organization) => inService({ subscriptionStatus: organization.subscription_status, gracePeriodEnd: organization.grace_period_end }, at))
    .map((organization) => {
      const zone = organizationTimeZone(organization);
      return { organizationId: organization.id, today: fiscalDate(zone, at), hour: localHour(zone, at) };
    })
    .filter((company) => company.hour >= hour);
  if (ready.length === 0) return [];

  const done: Array<{ run_key: string }> = await dataSource.query(`SELECT run_key FROM scheduled_job_runs WHERE job_name = $1 AND run_key = ANY($2::text[])`, [
    job,
    ready.map((company) => `${company.organizationId}:${company.today}`),
  ]);
  const finished = new Set(done.map((row) => row.run_key));
  return ready.filter((company) => !finished.has(`${company.organizationId}:${company.today}`)).map(({ organizationId, today }) => ({ organizationId, today }));
}
