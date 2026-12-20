import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { InternalServerError } from '../../i18n/localized.exception';

/**
 * The documents a company issues ITSELF to back a purchase, where its authority has them — the
 * Dominican E41 (purchase from someone who issues no comprobante), E43 (minor expenses) and E47
 * (payment abroad) — between the module that records the purchase and the one that issues
 * electronic documents (QA-01, R-02).
 *
 * Purchasing owns the purchase; electronic invoicing owns the ranges, the signature, the exchange
 * with the authority and the record of what it answered. Neither imports the other: Purchasing
 * reads the purchase out for the issuer through a {@link SelfIssuedPurchaseSource}, and asks for
 * the document through the issuer registered here. Both take the caller's transaction on purpose:
 * the number is drawn, written on the purchase and owed to the authority in the transaction that
 * posts the purchase, or none of it happens — a purchase posted without its document, or a number
 * spent on a purchase that rolled back, is exactly what this exists to prevent.
 */

/** One line of a purchase, as its document declares it. Amounts in the purchase's currency. */
export interface SelfIssuedPurchaseLine {
  description: string;
  quantity: number;
  unitPrice: number;
  /** `quantity × unitPrice`, as the purchase recorded it. */
  total: number;
  nature: 'GOODS' | 'SERVICES';
  /** The consumption-tax rate as a fraction; `0` for an exempt line. Stated on every line. */
  taxRate: number;
}

/** A purchase, read out for the document the company issues for it. */
export interface SelfIssuedPurchase {
  id: string;
  organizationId: string;
  branchId: string | null;
  /** The authority's type the company issues for it: `E41`. */
  documentType: string;
  /** The number it was issued under, once drawn. */
  fiscalNumber: string | null;
  /** When the authorisation the number was drawn under expires, `YYYY-MM-DD`. */
  fiscalNumberExpiresOn: string | null;
  /** The supplier's own reference, where they gave one: printed as the issuer's internal number. */
  reference: string | null;
  /** `YYYY-MM-DD`: the purchase's date, which is the document's. */
  date: string;
  dueDate: string;
  currencyCode: string;
  /** Units of the company's currency per unit of the purchase's. */
  exchangeRate: number;
  /**
   * How it is settled, by the authority's own code for the method (`payment_methods.fiscal_code`),
   * where it was settled on the day; null for a purchase on credit.
   */
  paymentFormCode: string | null;
  /** Who sold. Named on the document only where its type names a counterparty. */
  counterparty: {
    name: string;
    taxId: string | null;
    /** ISO 3166-1 alpha-2 of where the supplier is established; null where it was never recorded. */
    country: string | null;
    address: string | null;
    email: string | null;
  };
  lines: SelfIssuedPurchaseLine[];
  subtotal: number;
  taxAmount: number;
  total: number;
  /** Consumption tax the company withholds from the supplier. */
  taxWithheld: number;
  /** Income tax the company withholds from the supplier. */
  incomeTaxWithheld: number;
}

/** The module that records purchases, answering for its own table. */
export interface SelfIssuedPurchaseSource {
  /** Stable and unique, and the name a submission records: `vendor_bill`. */
  readonly sourceName: string;
  /** The purchase as it stands, read through the caller's manager; null when there is none. */
  read(manager: EntityManager, organizationId: string, purchaseId: string): Promise<SelfIssuedPurchase | null>;
}

/** The number a purchase's document was issued under. */
export interface SelfIssuedNumber {
  fiscalNumber: string;
  documentType: string;
  /** The consecutive the range counts, bare, and its series (`''` where the market has none). */
  sequence: number;
  series: string;
  /** `YYYY-MM-DD`, or null where the authorisation does not expire. */
  expiresOn: string | null;
}

/** Where a purchase's document stands with the authority, as a screen shows it. */
export interface SelfIssuedStanding {
  submissionId: string;
  documentType: string | null;
  fiscalNumber: string | null;
  /** The submission's status (`PENDING`, `SENT`, `ACCEPTED`, `REJECTED`, `CONTINGENCY`…). */
  status: string;
  trackingId: string | null;
  /** What the authority said, verbatim. */
  messages: string[];
  /** This application's own notice on where the document stands, by key and parameters. */
  notice: { messageKey: string; params: Record<string, unknown> } | null;
  attempts: number;
  nextAttemptAt: Date | null;
  reviewRequiredAt: Date | null;
  sentAt: Date | null;
  respondedAt: Date | null;
}

/** What electronic invoicing does for a purchase's document. */
export interface SelfIssuedPurchaseIssuer {
  /**
   * Inside the caller's transaction: draw the document's number, have the caller write it on the
   * purchase (`record`), owe the document to the authority, and check — with nothing signed or
   * sent — that the document would be built. Refused, the transaction rolls back and no number is
   * spent. Throws a localized 4xx naming why.
   */
  issue(
    manager: EntityManager,
    request: { organizationId: string; countryCode: string; sourceName: string; purchaseId: string; documentType: string; date: string },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<SelfIssuedNumber>;
  /** After the purchase commits: build, sign and send the document. Whatever it does not finish the reconciler does. */
  transmit(organizationId: string, purchaseId: string): Promise<void>;
  /** Where each purchase's document stands; purchases with none are absent. */
  standings(organizationId: string, purchaseIds: readonly string[]): Promise<Map<string, SelfIssuedStanding>>;
  /**
   * Inside the caller's transaction, before the purchase is voided: refuse while the authority may
   * hold or be about to hold its document (it is corrected with a note, never by voiding), and
   * otherwise withdraw it so it is never sent. Answers whether the purchase had a document.
   */
  withdrawForVoid(manager: EntityManager, organizationId: string, purchaseId: string): Promise<boolean>;
}

/**
 * Where electronic invoicing registers its issuer and Purchasing its purchases, so the two meet
 * without importing each other.
 *
 * Asking for a document with no issuer registered is refused rather than answered: a purchase
 * posted «with» a document nobody issued is the failure this exists to stop.
 */
@Injectable()
export class SelfIssuedPurchaseRegistry {
  private issuer: SelfIssuedPurchaseIssuer | null = null;
  private readonly sources = new Map<string, SelfIssuedPurchaseSource>();

  registerIssuer(issuer: SelfIssuedPurchaseIssuer): void {
    if (this.issuer && this.issuer !== issuer) {
      throw new Error('A self-issued purchase document issuer is already registered; refusing a second one.');
    }
    this.issuer = issuer;
  }

  registerSource(source: SelfIssuedPurchaseSource): void {
    const existing = this.sources.get(source.sourceName);
    if (existing && existing !== source) {
      throw new Error(`Self-issued purchases already answered by another «${source.sourceName}» source.`);
    }
    this.sources.set(source.sourceName, source);
  }

  reset(): void {
    this.issuer = null;
    this.sources.clear();
  }

  /** The issuer; refused when none is registered. */
  requireIssuer(): SelfIssuedPurchaseIssuer {
    if (!this.issuer) throw new InternalServerError('einvoicing.self_issued_purchase_issuer_unavailable');
    return this.issuer;
  }

  /** The issuer, or null in a deployment without electronic invoicing (a read can say «none»). */
  optionalIssuer(): SelfIssuedPurchaseIssuer | null {
    return this.issuer;
  }

  /** The source a submission names; refused when it is not registered. */
  requireSource(sourceName: string): SelfIssuedPurchaseSource {
    const source = this.sources.get(sourceName);
    if (!source) throw new InternalServerError('einvoicing.self_issued_purchase_source_unavailable', { source: sourceName });
    return source;
  }
}
