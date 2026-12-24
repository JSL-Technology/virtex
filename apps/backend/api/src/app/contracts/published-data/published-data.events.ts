import type { PublishedSubject } from '../../markets';

/** A version took force, told after the commit: whoever keeps a copy of the facts renews it. */
export const PUBLISHED_DATA_IN_FORCE = 'published-data.in-force';

export interface PublishedDataInForceEvent {
  readonly dataset: string;
  readonly country: string;
  readonly subject: PublishedSubject;
  readonly versionId: string;
}

/** Something the platform's team has to do about a dataset. */
export const PUBLISHED_DATA_NEEDS_ATTENTION = 'published-data.needs-attention';

export interface PublishedDataNeedsAttentionEvent {
  readonly dataset: string;
  readonly country: string;
  readonly subject: PublishedSubject;
  readonly authority: string;
  /**
   * `draft`: the machine read a new publication. `proposal`: somebody else has to decide.
   * `expiring` and `expired`: the content stops having an answer. `source_changed`: an official page
   * says something new. `source_refused`: the authority does not let the platform read it.
   * `delivery_failed`: some company is still without the version in force after several attempts.
   */
  readonly matter: 'draft' | 'proposal' | 'in_force' | 'expiring' | 'expired' | 'source_changed' | 'source_refused' | 'delivery_failed';
  readonly versionId: string | null;
  /** Never told what they themselves did. */
  readonly actorUserId: string | null;
  readonly coversUntil?: string | null;
}

/** An official page says something it did not say the last time, with what it says now. */
export const PUBLICATION_CHANGED = 'published-data.publication-changed';

export interface PublicationChangedEvent {
  readonly dataset: string;
  readonly sourceCode: string;
  readonly title: string;
  readonly url: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}
