import { Injectable } from '@nestjs/common';

/**
 * What the tax authority says about a document a supplier issued to the company (audit
 * 2026-12-12, H-04). The values are the `authority_status` column of `received_fiscal_documents`.
 */
export enum ReceivedAuthorityStatus {
  ACCEPTED = 'ACCEPTED',
  CONDITIONAL = 'CONDITIONAL',
  REJECTED = 'REJECTED',
  NOT_FOUND = 'NOT_FOUND',
}

/** The outcome of asking; `checked: false` when no question could be asked, and why. */
export type ReceivedVerification =
  | { checked: true; status: ReceivedAuthorityStatus; checkedAt: Date }
  | { checked: false; reason: 'no_authority_query' | 'external_effects_disabled' | 'not_offered_in_environment' };

/** The authority's word on a received document, answered by electronic invoicing. */
export interface ReceivedDocumentVerifier {
  verify(organizationId: string, receivedId: string): Promise<ReceivedVerification>;
}

/**
 * Where electronic invoicing registers its verifier, so Purchasing asks before proposing a bill
 * from a supplier's document without importing electronic invoicing.
 *
 * A deployment without electronic invoicing has no received documents either, so asking with no
 * verifier registered answers «no question could be asked» rather than failing.
 */
@Injectable()
export class ReceivedDocumentVerifierRegistry {
  private registered: ReceivedDocumentVerifier | null = null;

  register(verifier: ReceivedDocumentVerifier): void {
    if (this.registered && this.registered !== verifier) {
      throw new Error('A received-document verifier is already registered; refusing a second one.');
    }
    this.registered = verifier;
  }

  reset(): void {
    this.registered = null;
  }

  async verify(organizationId: string, receivedId: string): Promise<ReceivedVerification> {
    if (!this.registered) return { checked: false, reason: 'no_authority_query' };
    return this.registered.verify(organizationId, receivedId);
  }
}
