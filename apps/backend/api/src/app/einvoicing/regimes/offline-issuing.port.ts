import type { EntityManager } from 'typeorm';
import type { SealedFiscalDocument } from './fiscal-regime.types';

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

/** A sale as the till that signed its document rang it, and as the server is about to record it. */
export interface TillSaleRecord {
  /** The document's number in the company's own records. */
  internalNumber: string;
  fiscalNumber: string;
  /** `YYYY-MM-DD`: when the number's authorisation ends. */
  numberExpiresOn: string | null;
  issuedAt: Date;
  buyerTaxId: string | null;
  buyerName: string | null;
  lines: ReadonlyArray<{
    name: string;
    quantity: number;
    price: number;
    /** As a fraction. */
    taxRate: number;
    tax: number;
    /** What was taken off the line, its share of the ticket's discount included; 0 when nothing was. */
    discount: number;
    isService: boolean;
  }>;
  /** What each way of paying contributed, net of change. */
  settlement: ReadonlyArray<{ method: 'cash' | 'card' | 'transfer' | 'other'; amount: number }>;
}

/** A document a till signed by itself, and what it was signed with. */
export interface TillSignedDocument {
  payload: string;
  sale: TillSaleRecord;
  /** {@link OfflineIssuingDescription.issuer}, as the till had it. */
  issuer: Readonly<Record<string, unknown>>;
  /** SHA-256 of the certificate delivered with the key, hexadecimal. */
  certificateThumbprint: string;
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

  /**
   * The document as sealed, once it is proved to be exactly the one this sale makes, signed with the
   * company's certificate; and the fiscal attributes it declared, for the sale's record. Anything
   * else is refused: what is sent to the authority in the company's name is what its books say.
   *
   * Not whether the authority will take it: the customer has it already, so that is the authority's
   * to say, and the till checked its rules before signing.
   */
  accept(document: TillSignedDocument): { sealed: SealedFiscalDocument; fiscalAttributes: Record<string, string> };
}
