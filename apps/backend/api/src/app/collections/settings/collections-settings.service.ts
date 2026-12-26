import { Injectable } from '@nestjs/common';
import { DomainSettingsRegistry, SettingsFieldRule } from '../../contracts/settings/domain-settings.contract';
import { booleanField } from '../../contracts/settings/settings-field-rules';
import { normalizeReminderDays } from '../../contracts/collections/reminder-schedule.contract';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { CollectionsSettings } from './collections-settings.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** Days from a due date, as the reminder schedule reads them: whole, bounded, distinct, in order. */
const reminderDaysField = (): SettingsFieldRule<number[]> => ({
  validate: (value) => {
    const result = normalizeReminderDays(value);
    return result.ok ? { ok: true, value: result.days } : { ok: false, key: result.key, params: result.params };
  },
});

/** The reminders the company sends on its own (TES-13), owned by collections (ARQ-03, ADR-0040). */
@Injectable()
export class CollectionsSettingsService extends DomainSettingsProvider<CollectionsSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'collections',
      entity: CollectionsSettings,
      fields: { collectionsAutomaticReminders: booleanField(), collectionsReminderDays: reminderDaysField() },
    });
  }
}
