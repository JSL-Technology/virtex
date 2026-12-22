import type { EntityManager } from 'typeorm';

/** What a regime says of a company so one of its tills can issue documents without the server. */
export interface OfflineIssuingDescription {
  /** The regime's name for what the till must know how to build, with its version. */
  format: string;
  /** Everything the till needs besides the sale and the key. Only the till's signer reads it. */
  profile: Readonly<Record<string, unknown>>;
  /**
   * The part of the profile the documents state of the company, kept with the lease: the server
   * rebuilds a document from what the till had, not from what the company changed in the meantime.
   */
  issuer: Readonly<Record<string, unknown>>;
}

/**
 * Issuing documents where the server cannot be reached (R-05). A regime has it when its authority
 * lets a taxpayer without connectivity seal documents and send them afterwards, and when the seal
 * is complete by itself — no number, stamp or authorisation asked of anyone at the time of the sale.
 */
export interface OfflineIssuingPort {
  /**
   * The company as a till's documents will state it. Refuses (`FiscalDocumentRefusedError`) a
   * company whose documents the authority would reject: better known while there is a server to say
   * so than at a till that has already handed them out.
   */
  describe(context: { organizationId: string; manager: EntityManager }): Promise<OfflineIssuingDescription>;
}
