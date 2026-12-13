import { HttpErrorResponse } from '@angular/common/http';
import type { PosPayment, PosSale, ProcessSalePayload } from '../core/pos-api.service';
import type { PricedLine } from './cart';

/** A comprobante the server reserved for this terminal, to print on a sale rung offline. */
export interface OfflineNumber {
  fiscalNumber: string;
  documentType: string;
  /** `YYYY-MM-DD`: the authorization's expiry, after which it is no comprobante. */
  expiresOn: string | null;
}

/** What the terminal keeps on the device for when it loses the server. */
export interface OfflineHolding {
  numbers: OfflineNumber[];
  /**
   * The company issues e-CF: a pre-printed comprobante is valid only under a contingency declared
   * in the DGII's Oficina Virtual (Instructivo de Contingencia de FE; Decreto 587-24, art. 40.2).
   */
  contingencyRequired: boolean;
  /**
   * Until when the contingency the server knew of covers pre-printed sales (ISO 8601); null or
   * absent when none did the last time the till could ask.
   */
  contingencyCoveredUntil?: string | null;
}

/**
 * The cashier's record that the contingency was declared in the Oficina Virtual after the till lost
 * the server, which therefore cannot know of it (audit 2026-12-12, H-05). Kept on the device with
 * who recorded it and when; the server still checks every sale against the declared contingency
 * when it receives it.
 */
export interface ContingencyAttestation {
  reference: string;
  attestedAt: string;
  attestedBy: string | null;
}

/**
 * Whether the till may print a pre-printed comprobante at `at`: always where the company does not
 * issue e-CF; otherwise only inside a contingency the server reported, or one the cashier recorded
 * as declared. Without either, printing would hand the customer a receipt that is no comprobante.
 */
export function paperAllowed(holding: OfflineHolding, at: Date, attestation: ContingencyAttestation | null): boolean {
  if (!holding.contingencyRequired) return true;
  if (holding.contingencyCoveredUntil && at.getTime() <= Date.parse(holding.contingencyCoveredUntil)) return true;
  return Boolean(attestation?.reference.trim());
}

/** A sale rung offline, waiting for the server. */
export interface QueuedSale {
  /** The idempotency key it is delivered with, every time: it is one sale however often it is sent. */
  key: string;
  payload: ProcessSalePayload & { offline: { fiscalNumber: string; issuedAt: string } };
  /** The ticket as the till printed it. */
  sale: PosSale;
  /** The server refused it for a reason a person must fix; it stays queued and is retried. */
  errorKey?: string;
  /** The contingency the cashier recorded as declared when it was rung, if that is what allowed it. */
  contingency?: ContingencyAttestation;
}

/**
 * Whether a failed request means the server could not be reached — not that it refused. Only then
 * does the till sell offline: a refusal (prices changed, no shift, a buyer's RNC that does not
 * check) is an answer, and selling past it would hide it.
 */
export function isUnreachable(error: unknown): boolean {
  return error instanceof HttpErrorResponse && [0, 502, 503, 504].includes(error.status);
}

/** The first held number still valid on `today` (`YYYY-MM-DD`), and the ones left after it. */
export function takeNumber(
  numbers: readonly OfflineNumber[],
  today: string,
): { number: OfflineNumber | null; rest: OfflineNumber[] } {
  const valid = numbers.filter((number) => !number.expiresOn || number.expiresOn >= today);
  const [number, ...rest] = valid;
  return { number: number ?? null, rest };
}

/**
 * The ticket of a sale rung offline, as the server will record it: the lines priced as the till
 * showed them, the reserved comprobante, and the moment it was rung.
 */
export function offlineTicket(input: {
  id: string;
  terminalId: string;
  shiftId: string;
  cashierId: string | null;
  /** The ticket's lines as they were charged, discounts included (`priceLines`). */
  lines: readonly PricedLine[];
  totals: { subtotal: number; tax: number; total: number; discount?: number };
  payments: PosPayment[];
  customerName: string | null;
  number: OfflineNumber;
  issuedAt: string;
}): PosSale {
  const tendered = input.payments.reduce((sum, payment) => sum + payment.amount, 0);
  return {
    id: input.id,
    terminalId: input.terminalId,
    shiftId: input.shiftId,
    cashierId: input.cashierId,
    items: input.lines.map(({ line, discount, subtotal, tax }) => ({
      productId: line.productId,
      productName: line.name,
      price: line.price,
      quantity: line.quantity,
      taxRate: line.taxRate,
      ...(discount > 0 ? { discountAmount: discount } : {}),
      lineSubtotal: subtotal,
      lineTax: tax,
    })),
    subtotal: input.totals.subtotal,
    discountTotal: input.totals.discount ?? 0,
    tax: input.totals.tax,
    total: input.totals.total,
    paymentMethod: input.payments.length === 1 ? input.payments[0].method : input.payments.length ? 'mixed' : null,
    customerName: input.customerName,
    customerTaxId: null,
    payments: input.payments,
    amountTendered: Math.round(tendered * 100) / 100,
    changeDue: Math.max(0, Math.round((tendered - input.totals.total) * 100) / 100),
    status: 'PAID',
    fiscalNumber: input.number.fiscalNumber,
    fiscalDocumentType: input.number.documentType,
    fiscalStamp: null,
    offline: true,
    createdAt: input.issuedAt,
  };
}
