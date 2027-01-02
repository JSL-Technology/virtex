import { Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import {
  DEFAULT_REMINDER_DAYS,
  REMINDER_DAY_MAX,
  REMINDER_DAY_MIN,
  REMINDER_STEPS_MAX,
} from '../../contracts/collections/reminder-schedule.contract';

/** The payment reminders the company sends on its own (TES-13; ARQ-03, ADR-0040). */
@Check(
  'CHK_collections_settings_reminder_days',
  `cardinality("collections_reminder_days") BETWEEN 1 AND ${REMINDER_STEPS_MAX} AND ${REMINDER_DAY_MIN} <= ALL ("collections_reminder_days") AND ${REMINDER_DAY_MAX} >= ALL ("collections_reminder_days")`,
)
@Entity({ name: 'collections_settings' })
export class CollectionsSettings extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_collections_settings_organization' })
  organization?: unknown;

  /**
   * Whether reminders go out on their own, on `collectionsReminderDays`. Off until the company turns
   * it on: e-mail to its customers is the company's decision, not a default the product makes.
   */
  @Column({ name: 'collections_automatic_reminders', type: 'boolean', default: false })
  collectionsAutomaticReminders!: boolean;

  /** The days, from an invoice's due date, a reminder goes out on (`reminder-schedule.contract`). */
  @Column({ name: 'collections_reminder_days', type: 'int', array: true, default: `{${DEFAULT_REMINDER_DAYS.join(',')}}` })
  collectionsReminderDays!: number[];
}
