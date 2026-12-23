import { InjectionToken } from '@angular/core';

/**
 * Whether the person can open a settings section, asked by whoever offers a way to it.
 *
 * The sections, with their permission and their market, are declared by Settings
 * (`settings-registry.ts`). The base of the client cannot import a feature, so the feature answers
 * here (`app.config.ts`).
 */
export const CAN_OPEN_SETTINGS = new InjectionToken<(section: string) => boolean>('CAN_OPEN_SETTINGS', {
  providedIn: 'root',
  factory: () => () => true,
});
