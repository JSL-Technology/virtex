import type { LanguageCode } from '@virtex/shared/types';

/** A notice for one person: catalogue keys and their parameters, rendered in the reader's language. */
export interface InAppNotice {
  titleKey: string;
  bodyKey: string;
  params?: Record<string, unknown>;
  /** Where the notice leads in the client (`/settings/billing`). */
  link?: string | null;
  /** The company it is about, so a person in two companies sees each one's in its place. */
  organizationId?: string | null;
}

/**
 * Telling a person something in the product's notification centre (ARQ-01).
 *
 * The subscription's billing notices (`saas`, Identity) used to inject `NotificationsService`,
 * which is Configuration: a lower module importing a higher one, and one of the module cycles the
 * boundary gate measured. The notification centre binds this port (`NotificationsModule`), so a
 * module of any layer can notify without importing it.
 */
export abstract class InAppNotices {
  abstract notify(userId: string, language: LanguageCode, notice: InAppNotice): Promise<void>;
}
