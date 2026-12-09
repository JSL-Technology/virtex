import type { EarlyPaymentDiscountOffer, PaymentScheduleLine } from '@virtex/shared/types';
import type { EntityManager } from 'typeorm';

/**
 * When a document falls due, as a contract (ARQ-11).
 *
 * Invoices, quotes turned into invoices and supplier bills each computed a due date from a number of
 * days, with three different fallbacks. They now ask this contract, inside their own transaction,
 * and store what it answers: the term, the schedule it gave and the early-payment discount it
 * offers. `PaymentTermsModule` binds it; an abstract class so that it is its own injection token.
 */

/** What a document knows when it asks. In order of precedence, the first that applies wins. */
export interface DueScheduleRequest {
  organizationId: string;
  issueDate: string;
  /** In the document's currency. */
  total: number;
  currencyCode: string;
  /** 1. A term chosen on the document itself. */
  paymentTermId?: string | null;
  /**
   * 2. A due date typed on the document, with no term: one installment on that date. Given WITH a
   *    term it must be the date the term gives, or the request is refused — a document cannot say
   *    two different things about when it is due.
   */
  dueDate?: string | null;
  /** 3. The term of the customer or supplier the document is for. */
  partyPaymentTermId?: string | null;
  /** 4. Otherwise the company's default term; with none, due on the issue date. */
}

export interface DueSchedule {
  /** Null when the date was typed by hand (or nothing applied). */
  paymentTermId: string | null;
  schedule: PaymentScheduleLine[];
  /** The last installment's date: by when everything is due. */
  dueDate: string;
  earlyPaymentDiscount: EarlyPaymentDiscountOffer | null;
}

export abstract class PaymentTerms {
  abstract dueScheduleFor(request: DueScheduleRequest, manager?: EntityManager): Promise<DueSchedule>;

  /**
   * That a term may be assigned to a customer or supplier: it exists in the company and is active.
   * Throws the localized error otherwise.
   */
  abstract assertAssignable(organizationId: string, paymentTermId: string, manager?: EntityManager): Promise<void>;

  /**
   * The company's active single-installment term of `days` days — how a number of days arriving
   * from an import file or an older client is understood. Null when the company has none.
   */
  abstract singleInstallmentTermOf(organizationId: string, days: number, manager?: EntityManager): Promise<string | null>;

  /** The id of the company's active term with this code (case-insensitive), or null. For import files. */
  abstract activeTermIdByCode(organizationId: string, code: string, manager?: EntityManager): Promise<string | null>;

  /**
   * Code and, for a single-installment term, its days, by term id — how an export file names the
   * terms its rows carry.
   */
  abstract describe(organizationId: string, ids: readonly string[]): Promise<Map<string, { code: string; creditDays: number | null }>>;
}
