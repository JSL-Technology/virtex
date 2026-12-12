import type { SettingsFieldRule } from './domain-settings.contract';

/**
 * The rules a settings value is checked against, shared by every domain that owns settings
 * (ARQ-03). Each refusal is a catalogue key with its parameters, so the screen says which bound
 * was broken, in the reader's language.
 */

export const enumField = <T extends string>(values: readonly T[], nullable = false): SettingsFieldRule<T | null> => ({
  validate: (value) =>
    (nullable && value === null) || values.includes(value as T)
      ? { ok: true, value: value as T | null }
      : { ok: false, key: 'organizations.settings.invalid_option', params: { options: values.join(', ') } },
});

export const intField = (min: number, max: number): SettingsFieldRule<number> => ({
  validate: (value) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max
      ? { ok: true, value: value as number }
      : { ok: false, key: 'organizations.settings.integer_between', params: { min, max } },
});

export const booleanField = (): SettingsFieldRule<boolean> => ({
  validate: (value) =>
    typeof value === 'boolean' ? { ok: true, value } : { ok: false, key: 'organizations.settings.yes_or_no' },
});

export const fractionField = (min: number, max: number): SettingsFieldRule<number> => ({
  validate: (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
      ? { ok: true, value }
      : { ok: false, key: 'organizations.settings.number_between', params: { min, max } },
});
