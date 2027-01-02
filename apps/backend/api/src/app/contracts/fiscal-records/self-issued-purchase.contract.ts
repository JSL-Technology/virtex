import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { InternalServerError } from '../../i18n/localized.exception';
import type { AuthorityMessageView, PaymentSettlementKind } from '../../markets';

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

/** The name Purchasing's bills are read under, and the column a submission names them by. */
export const VENDOR_BILL_PURCHASES = 'vendor_bill';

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
  /** The consumption tax of the line, as the purchase computed it; the lines' add up to its own. */
  taxAmount: number;
}

/** Who sold, as the purchase's supplier record names them when the document is built. */
export interface SelfIssuedCounterparty {
  name: string;
  taxId: string | null;
  /** The market's code for the kind of identifier (`RNC`, `CEDULA`, `FOREIGN_TAX_ID`), where recorded. */
  documentType: string | null;
  /** ISO 3166-1 alpha-2 of the state that issued the identifier, where recorded. */
  documentCountry: string | null;
  /** ISO 3166-1 alpha-2 of where the supplier is established; null where it was never recorded. */
  country: string | null;
  /** The supplier's fiscal classification (`TaxpayerType`), where recorded. */
  taxpayerType: string | null;
  address: string | null;
  email: string | null;
  contactPerson: string | null;
  phone: string | null;
}

/** A purchase, read out for the document the company issues for it. */
export interface SelfIssuedPurchase {
  id: string;
  organizationId: string;
  branchId: string | null;
  /** The authority's type the company issues for it: `E41`. */
  documentType: string;
  /** The number it was issued under, once drawn, with the consecutive and series it was drawn as. */
  fiscalNumber: string | null;
  fiscalSequence: number | null;
  fiscalSeries: string | null;
  /** When the authorisation the number was drawn under expires, `YYYY-MM-DD`. */
  fiscalNumberExpiresOn: string | null;
  /** `YYYY-MM-DD`: the purchase's date, which is the document's. */
  date: string;
  dueDate: string;
  currencyCode: string;
  /** Units of the company's currency per unit of the purchase's. */
  exchangeRate: number;
  /**
   * How it was settled, in the vocabulary every document speaks (`payment_methods.kind`: `CASH`,
   * `BANK_TRANSFER`…); null where no method was stated, which is a purchase on credit.
   */
  paymentKind: PaymentSettlementKind | null;
  counterparty: SelfIssuedCounterparty;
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
  /** Stable and unique: {@link VENDOR_BILL_PURCHASES}. */
  readonly sourceName: string;
  /**
   * The purchase as it stands, read through the caller's manager; null when there is none.
   *
   * `issuedAs` names the electronic type of the document that replaces one the company issued on
   * paper during a contingency (Decreto 587-24, art. 41): the purchase carries the paper number and
   * is read as that type, refused — a localized 4xx naming what is missing — where its figures could
   * not be declared line by line.
   */
  read(manager: EntityManager, organizationId: string, purchaseId: string, issuedAs?: string | null): Promise<SelfIssuedPurchase | null>;
  /**
   * The purchase's counterparty taken again from the record the company keeps of them, through the
   * caller's manager, before a document the company issues for it is built again: the one that
   * replaces a contingency's paper document, or one sent again after the authority rejected it.
   * What was wrong is corrected where it is recorded. Refused by the database once a document the
   * authority accepted backs the purchase.
   */
  restateCounterparty(manager: EntityManager, organizationId: string, purchaseId: string): Promise<void>;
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

/** What voiding a purchase, or sending its document again, asks of the issuer. */
export interface SelfIssuedCorrection {
  organizationId: string;
  purchaseId: string;
  actorUserId: string | null;
  reason: string;
  /** The number the purchase carries, as it was drawn; null for one documented on paper. */
  current: SelfIssuedNumber | null;
}

/** One attempt of a purchase's document the authority rejected or never received, kept as it was. */
export interface SelfIssuedRejection {
  fiscalNumber: string | null;
  cause: 'REJECTED' | 'NEVER_DELIVERED';
  /** What the authority said, verbatim; empty for a document it never received. */
  messages: string[];
  /** The same words as a screen shows them: each in the reader's language where the catalogue knows it. */
  authorityMessages: AuthorityMessageView[];
  /** Why the regime refused to build it, by key, for one it never received. */
  refusal: { issues: Array<{ field: string; messageKey: string; params?: Record<string, unknown> }> } | null;
  rejectedAt: Date;
  /** `REISSUED` or `ANNULLED` once someone acted on it; null while it waits. */
  resolution: string | null;
  resolvedFiscalNumber: string | null;
}

/** Where a purchase's document stands with the authority, as a screen shows it. */
export interface SelfIssuedStanding {
  documentType: string | null;
  fiscalNumber: string | null;
  /** The submission's status (`PENDING`, `SENT`, `ACCEPTED`, `REJECTED`, `CONTINGENCY`…). */
  status: string;
  /**
   * The paper number this document replaces, for a purchase documented during a contingency (Decreto
   * 587-24, art. 41); null where it is the purchase's own document.
   */
  replaces: string | null;
  trackingId: string | null;
  /** The security code the document was sealed with, once sealed. */
  securityCode: string | null;
  /** Where the buyer — or anyone — checks the document against the authority, once sealed. */
  verificationUrl: string | null;
  /** What the authority said, verbatim. */
  messages: string[];
  /** The same words as a screen shows them: each in the reader's language where the catalogue knows it. */
  authorityMessages: AuthorityMessageView[];
  /** This application's own notice on where the document stands, by key and parameters. */
  notice: { messageKey: string; params?: Record<string, unknown> } | null;
  /** Why the authority holds no valid document for it, or null where it may hold one. */
  cause: 'REJECTED' | 'NEVER_DELIVERED' | null;
  /** Whether a reissue would keep the number: the authority did not spend it and it has not expired. */
  numberReusable: boolean;
  attempts: number;
  nextAttemptAt: Date | null;
  reviewRequiredAt: Date | null;
  sentAt: Date | null;
  respondedAt: Date | null;
}

/** A purchase's document in full, for its own page: where it stands and every attempt rejected. */
export interface SelfIssuedDocument extends SelfIssuedStanding {
  rejections: SelfIssuedRejection[];
}

/** What a purchase asks of the document before it is posted. */
export interface SelfIssuedRequest {
  organizationId: string;
  countryCode: string;
  documentType: string;
  /** `YYYY-MM-DD`: the purchase's date, which the document carries. */
  date: string;
}

/** What electronic invoicing does for a purchase's document. */
export interface SelfIssuedPurchaseIssuer {
  /**
   * Whether the company owed an electronic document for a purchase it backs with one of its own on
   * paper (`documentType`: `B11`): the type it owed (`E41`), or null where the paper is good — the
   * company was not issuing electronically on that date, or a contingency it declared covers it.
   */
  electronicOwedFor(manager: EntityManager, request: SelfIssuedRequest): Promise<string | null>;
  /**
   * {@link issue}, undone: everything an issue checks — the market offers the type, the company can
   * sign and transmit, a range in force holds a number, the regime would build the document — with
   * no number drawn, nothing owed and nothing left written on the purchase. Asked when a purchase
   * goes for approval, so nobody approves one that could not then be posted. Throws what `issue`
   * would throw.
   */
  rehearse(
    manager: EntityManager,
    request: SelfIssuedRequest & { purchaseId: string },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<void>;
  /**
   * Inside the caller's transaction: draw the document's number, have the caller write it on the
   * purchase (`record`), owe the document to the authority, and check — with nothing signed or
   * sent — that the document would be built. Refused, the transaction rolls back and no number is
   * spent. Throws a localized 4xx naming why.
   */
  issue(
    manager: EntityManager,
    request: SelfIssuedRequest & { purchaseId: string },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<SelfIssuedNumber>;
  /**
   * After the purchase commits: build, sign and send the document, on its own connection. Returns at
   * once; whatever it does not finish the reconciler does.
   */
  transmit(organizationId: string, purchaseId: string): void;
  /** Where each purchase's document stands; purchases with none are absent. */
  standings(organizationId: string, purchaseIds: readonly string[]): Promise<Map<string, SelfIssuedStanding>>;
  /** One purchase's document, with every attempt rejected; null where it has none. */
  document(organizationId: string, purchaseId: string): Promise<SelfIssuedDocument | null>;
  /**
   * Inside the caller's transaction, a document the authority rejected or never received sent again,
   * corrected: under the same number where the authority did not spend it and it has not expired,
   * under a new one otherwise, which the caller writes on the purchase (`record`). Checked before the
   * transaction commits, like an issue. Refused where the authority holds, or may hold, a valid one.
   */
  reissue(
    manager: EntityManager,
    request: SelfIssuedCorrection & { current: SelfIssuedNumber },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<SelfIssuedNumber>;
  /**
   * Inside the caller's transaction, before the purchase is voided: refuse while the authority holds
   * or may hold its document (once it holds it, it is corrected with a note, never by voiding), and
   * otherwise withdraw it so it is never sent, giving its number back where the authority did not
   * spend it. The document that replaces one issued on paper is withdrawn the same way: the
   * authority holds the purchase under it. Answers whether the purchase had a document.
   */
  withdrawForVoid(manager: EntityManager, request: SelfIssuedCorrection): Promise<boolean>;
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
