import { Column, Entity, PrimaryColumn } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * A reminder of a deadline already sent. It is what makes each one go out once, and what lets a day
 * the job did not run be made up for the next one.
 */
@Entity({ name: 'filing_deadline_notices' })
export class FilingDeadlineNotice {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid', primaryKeyConstraintName: 'PK_filing_deadline_notices' })
  organizationId: string;

  @TenantOwned('FK_filing_deadline_notices_organization')
  organization?: TenantRef;

  @PrimaryColumn({ type: 'varchar', length: 40, primaryKeyConstraintName: 'PK_filing_deadline_notices' })
  obligation: string;

  @PrimaryColumn({ type: 'varchar', length: 10, primaryKeyConstraintName: 'PK_filing_deadline_notices' })
  period: string;

  /** Which of the company's reminders it was: days before the deadline, or −1 once it passed. */
  @PrimaryColumn({ name: 'days_before', type: 'smallint', primaryKeyConstraintName: 'PK_filing_deadline_notices' })
  daysBefore: number;

  /** The deadline as it was told: one that moves is told again. */
  @PrimaryColumn({ name: 'due_on', type: 'date', primaryKeyConstraintName: 'PK_filing_deadline_notices' })
  dueOn: string;

  @Column({ name: 'sent_at', type: 'timestamptz' })
  sentAt: Date;
}
