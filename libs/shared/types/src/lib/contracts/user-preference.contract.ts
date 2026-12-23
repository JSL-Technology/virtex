/**
 * What a person may arrange to their taste and find again on any machine, per company.
 *
 * A closed list: `/me/preferences/:key` refuses a key that is not here. Adding one is adding it here.
 */
export const USER_PREFERENCE_KEYS = ['reports.indicators'] as const;
export type UserPreferenceKey = (typeof USER_PREFERENCE_KEYS)[number];

export interface StoredPreference<T = unknown> {
  /** The version of the payload's shape it was written with. */
  schemaVersion: number;
  payload: T;
  revision: number;
  updatedAt: string;
}

/** What saving answers: the new revision, or what somebody else saved in between. */
export type SavedPreference<T = unknown> = StoredPreference<T> | { conflict: true; current: StoredPreference<T> };
