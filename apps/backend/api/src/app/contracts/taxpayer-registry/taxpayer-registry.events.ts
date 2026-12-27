import type { TaxpayerStatus } from '../../markets';
import type { TaxpayerSubjectType } from './taxpayer-registry.contract';

/**
 * What happens to a registry, published after the commit that makes it true.
 */

/** Something the platform's operators have to know or decide about a registry. */
export const REGISTRY_NEEDS_ATTENTION = 'taxpayer-registry.needs-attention';

export interface RegistryNeedsAttentionEvent {
  readonly countryCode: string;
  readonly authority: string;
  readonly matter: 'review' | 'review_overdue' | 'rejected' | 'failed' | 'stale' | 'activated' | 'correction' | 'not_collected';
  readonly versionId: number | null;
  /** Never told what they themselves did. */
  readonly actorUserId: string | null;
  /** Days since the authority wrote the version in force, for `stale`. */
  readonly ageDays?: number;
  /** The file that could not be brought, for `not_collected`. */
  readonly source?: string;
}

/** A state that changed among a company's own records when a version took force. */
export interface CounterpartChange {
  readonly subjectType: TaxpayerSubjectType;
  readonly subjectId: string;
  readonly name: string;
  readonly from: TaxpayerStatus | null;
  /** Null: the registry no longer lists the number. */
  readonly to: TaxpayerStatus | null;
}

/** One company's records whose state changed, together: one notice, not one per customer. */
export const COUNTERPARTS_CHANGED = 'taxpayer-registry.counterparts-changed';

export interface CounterpartsChangedEvent {
  readonly organizationId: string;
  readonly countryCode: string;
  readonly subjectType: TaxpayerSubjectType;
  readonly permission: string;
  readonly link: string;
  readonly authority: string;
  readonly publishedOn: string;
  readonly changes: readonly CounterpartChange[];
}

/** Nothing stops a company's documents any more: somebody answered for sending them. */
export const ISSUER_MAY_SEND = 'taxpayer-registry.issuer-may-send';

export interface IssuerMaySendEvent {
  readonly organizationId: string;
  readonly countryCode: string;
}
