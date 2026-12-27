import type { Destination, LanguageCode } from '@virtex/shared/types';

/** A notice as catalogue keys: what it means, for whoever reads it to see in their own language. */
export interface MemberNotice {
  titleKey: string;
  bodyKey: string;
  params?: Record<string, unknown>;
  /** What the notice is about, for the client to open. */
  destination?: Destination | null;
  /** The company it is about, so a person in two companies sees each one's in its place. */
  organizationId?: string | null;
}

/**
 * Telling a member something in the bell, for the module that knows what happened and to whom it
 * matters. `NotificationsService` implements it.
 */
export abstract class MemberNotices {
  /** `language` is the reader's, not that of whoever caused it. */
  abstract createLocalizedNotification(userId: string, language: LanguageCode, notice: MemberNotice): Promise<unknown>;

  /** When a notice of this kind last reached anybody in the company; null when none ever did. */
  abstract lastSentAt(organizationId: string, titleKey: string): Promise<Date | null>;
}
