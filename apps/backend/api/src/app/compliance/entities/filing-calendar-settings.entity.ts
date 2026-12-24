import { Check, Column, Entity, PrimaryColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/** A week before, the day before and the day itself, until the company says otherwise. */
export const DEFAULT_REMINDER_DAYS: readonly number[] = [7, 1, 0];
export const LONGEST_REMINDER_DAYS = 45;
export const MOST_REMINDERS = 6;

/** How a company wants to be reminded of its deadlines. An empty list: not at all. */
@Entity({ name: 'filing_calendar_settings' })
@Check(
  'CHK_filing_calendar_settings_reminder_days',
  `cardinality("reminder_days") <= ${MOST_REMINDERS} AND 0 <= ALL ("reminder_days") AND ${LONGEST_REMINDER_DAYS} >= ALL ("reminder_days")`,
)
export class FilingCalendarSettings {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_filing_calendar_settings' })
  organizationId: string;

  @TenantOwned('FK_filing_calendar_settings_organization')
  organization?: TenantRef;

  /** Days before the deadline a reminder goes out on. */
  @Column({ name: 'reminder_days', type: 'int', array: true })
  reminderDays: number[];

  @Column({ name: 'updated_by', type: 'uuid' })
  updatedBy: string;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
