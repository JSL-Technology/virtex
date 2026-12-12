import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DomainSettingsRegistry, SettingsFieldRule } from '../../contracts/settings/domain-settings.contract';
import { booleanField } from '../../contracts/settings/settings-field-rules';
import { normalizeReminderDays } from '../../contracts/collections/reminder-schedule.contract';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { CollectionsSettings } from './collections-settings.entity';

/** Days from a due date, as the reminder schedule reads them: whole, bounded, distinct, in order. */
const reminderDaysField = (): SettingsFieldRule<number[]> => ({
  validate: (value) => {
    const result = normalizeReminderDays(value);
    return result.ok ? { ok: true, value: result.days } : { ok: false, key: result.key, params: result.params };
  },
});

/** The reminders the company sends on its own (TES-13), owned by collections (ARQ-03, ADR-0038). */
@Injectable()
export class CollectionsSettingsService extends DomainSettingsProvider<CollectionsSettings> {
  constructor(dataSource: DataSource, registry: DomainSettingsRegistry) {
    super(dataSource, registry, {
      owner: 'collections',
      entity: CollectionsSettings,
      fields: { collectionsAutomaticReminders: booleanField(), collectionsReminderDays: reminderDaysField() },
    });
  }
}
