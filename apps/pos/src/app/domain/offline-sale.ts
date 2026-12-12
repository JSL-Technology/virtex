import { HttpErrorResponse } from '@angular/common/http';
import type { PosPayment, PosSale, ProcessSalePayload } from '../core/pos-api.service';
import { CartLine, lineSubtotal, lineTax } from './cart';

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
  lines: readonly CartLine[];
  totals: { subtotal: number; tax: number; total: number };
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
    items: input.lines.map((line) => ({
      productId: line.productId,
      productName: line.name,
      price: line.price,
      quantity: line.quantity,
      taxRate: line.taxRate,
      lineSubtotal: lineSubtotal(line),
      lineTax: lineTax(line),
    })),
    subtotal: input.totals.subtotal,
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
