import { HttpErrorResponse } from '@angular/common/http';
import { DAY_MS } from '@virtex/shared/formats';
import type { OfflineDocumentTypes } from '@virtex/shared/offline-signing';
import type { FiscalStamp, OfflineRinging, PosPayment, PosSale, ProcessSalePayload } from '../core/pos-api.service';
import type { PricedLine } from './cart';
import { sumInCurrency } from '@virtex/shared/money';

/** A comprobante the server reserved for this terminal, to print on a sale rung offline. */
export interface OfflineNumber {
  fiscalNumber: string;
  documentType: string;
  /** `YYYY-MM-DD`: the authorization's expiry, after which it is no comprobante. */
  expiresOn: string | null;
  /** It takes a document this device signs (R-05); absent or false, it is pre-printed. */
  electronic?: boolean;
}

/** What the terminal keeps on the device for when it loses the server. */
export interface OfflineHolding {
  numbers: OfflineNumber[];
  /** How many of each type the company wants it to hold (absent from an older server). */
  targets?: Array<{ documentType: string; count: number }>;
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
  /**
   * How many calendar days a contingency lasts; null where none is needed, absent from an older
   * server.
   */
  contingencyTermDays?: number | null;
}

/** What the server refuses a pre-printed comprobante with when no declared contingency covers it. */
const CONTINGENCY_NOT_DECLARED = 'einvoicing.paper_document_requires_contingency';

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
 * as declared — for as many days as a contingency lasts, never for the whole of a longer outage.
 * Without either, printing would hand the customer a receipt that is no comprobante.
 */
export function paperAllowed(holding: OfflineHolding, at: Date, attestation: ContingencyAttestation | null): boolean {
  if (!holding.contingencyRequired) return true;
  if (holding.contingencyCoveredUntil && at.getTime() <= Date.parse(holding.contingencyCoveredUntil)) return true;
  if (!attestation?.reference.trim()) return false;
  const days = holding.contingencyTermDays;
  return !days || at.getTime() <= Date.parse(attestation.attestedAt) + days * DAY_MS;
}

/** A sale rung offline, waiting for the server. */
export interface QueuedSale {
  /** The idempotency key it is delivered with, every time: it is one sale however often it is sent. */
  key: string;
  payload: ProcessSalePayload & { offline: OfflineRinging };
  /** The ticket as the till printed it. */
  sale: PosSale;
  /** The server refused it for a reason a person must fix; it stays queued and is retried. */
  errorKey?: string;
  /** What that reason is worded with, as the server sent it. */
  errorParams?: Record<string, unknown>;
  /** The contingency the cashier recorded as declared when it was rung, if that is what allowed it. */
  contingency?: ContingencyAttestation;
}

/** Sales the server will not take until the contingency they were rung under is registered. */
export interface UndeclaredContingency {
  sales: number;
  /** The latest moment it may have started to cover them all: when the first was allowed. */
  since: string;
  /** What the cashier recorded the declaration with, if they did. */
  reference: string | null;
}

/** What has to be registered for the queue to go through; null when nothing is. */
export function undeclaredContingency(queue: readonly QueuedSale[]): UndeclaredContingency | null {
  const waiting = queue.filter((item) => item.errorKey === CONTINGENCY_NOT_DECLARED);
  if (waiting.length === 0) return null;
  const allowedAt = waiting.map((item) => {
    const issuedAt = item.payload.offline.issuedAt;
    const recordedAt = item.contingency?.attestedAt;
    return recordedAt && Date.parse(recordedAt) < Date.parse(issuedAt) ? recordedAt : issuedAt;
  });
  return {
    sales: waiting.length,
    since: allowedAt.reduce((first, moment) => (Date.parse(moment) < Date.parse(first) ? moment : first)),
    reference: waiting.find((item) => item.contingency)?.contingency?.reference ?? null,
  };
}

/**
 * Whether a failed request means the server could not be reached — not that it refused. Only then
 * does the till sell offline: a refusal (prices changed, no shift, a buyer's RNC that does not
 * check) is an answer, and selling past it would hide it.
 */
export function isUnreachable(error: unknown): boolean {
  return error instanceof HttpErrorResponse && [0, 502, 503, 504].includes(error.status);
}

const inForce = (number: OfflineNumber, today: string) => !number.expiresOn || number.expiresOn >= today;

/** What the till would issue a sale on without the server: a document it signs, or a pre-printed one. */
export type OfflineRoute = 'ELECTRONIC' | 'PAPER';

export interface OfflineOutlook {
  /** Null when nothing valid can be issued. */
  route: OfflineRoute | null;
  /** How many sales can still be rung that way. */
  count: number;
  /** Why none can, as a catalogue key; null when one can. */
  refusal: string | null;
}

export interface OfflineMeans {
  holding: OfflineHolding | null;
  /** The types this device may sign now; null when it holds no authorisation in force. */
  signs: OfflineDocumentTypes | null;
  attestation: ContingencyAttestation | null;
  at: Date;
  /** The company's date at that moment, `YYYY-MM-DD`. */
  today: string;
}

/**
 * What a sale would be issued on, in the order the authority allows it.
 *
 * Losing the connection is no reason to print on paper: the document is issued electronically, kept,
 * and sent when the connection returns (DO: Decreto 587-24, art. 40.1). Pre-printed comprobantes are
 * for a company that cannot issue electronically and has declared it (art. 40.2), so they come first
 * while the declared contingency lasts — the till does what the server does — and otherwise only
 * when this device cannot sign. A buyer who wants the tax credit gets an electronic one or none:
 * a pre-printed one would need their identifier checked and a range of its own.
 */
export function offlineOutlook({ holding, signs, attestation, at, today }: OfflineMeans, buyer: boolean): OfflineOutlook {
  const held = (holding?.numbers ?? []).filter((number) => inForce(number, today));
  const signed = signs?.[buyer ? 'taxpayer' : 'consumer'] ?? null;
  const electronic = signed ? held.filter((number) => number.electronic && number.documentType === signed).length : 0;
  const paper = buyer ? 0 : held.filter((number) => !number.electronic).length;
  const mayPrint = holding !== null && paperAllowed(holding, at, attestation);
  const onPaper = Boolean(holding?.contingencyRequired && holding.contingencyCoveredUntil && at.getTime() <= Date.parse(holding.contingencyCoveredUntil));

  if (paper > 0 && onPaper) return { route: 'PAPER', count: paper, refusal: null };
  if (electronic > 0) return { route: 'ELECTRONIC', count: electronic, refusal: null };
  if (paper > 0 && mayPrint) return { route: 'PAPER', count: paper, refusal: null };
  const refusal = buyer
    ? signed
      ? 'pos.offline_sale.no_taxpayer_numbers'
      : 'pos.offline_buyer_tax_id'
    : paper > 0
      ? 'pos.offline_sale.contingency_not_declared'
      : 'pos.offline_sale.no_numbers';
  return { route: null, count: 0, refusal };
}

/** The next number in force for a document of this kind, and the ones left without it. */
export function takeNumber(
  numbers: readonly OfflineNumber[],
  today: string,
  /** The electronic type to be signed; null takes a pre-printed one. */
  signedType: string | null = null,
): { number: OfflineNumber | null; rest: OfflineNumber[] } {
  const at = numbers.findIndex(
    (number) => inForce(number, today) && (signedType ? Boolean(number.electronic) && number.documentType === signedType : !number.electronic),
  );
  return at < 0 ? { number: null, rest: [...numbers] } : { number: numbers[at], rest: numbers.filter((_, index) => index !== at) };
}

/**
 * What the till keeps of what the server says it holds, and what it gives back: numbers past their
 * authorisation, and any beyond what the company now wants it to hold — all of the electronic ones,
 * once this device stopped being authorised. The oldest are kept, which are spent first.
 *
 * Nothing printed is ever given back: those are left out of both.
 */
export function settleHolding(
  held: OfflineHolding,
  printed: ReadonlySet<string>,
  today: string,
): { kept: OfflineHolding; surplus: string[] } {
  const numbers = held.numbers.filter((number) => !printed.has(number.fiscalNumber));
  if (!held.targets) return { kept: { ...held, numbers }, surplus: [] };
  const wanted = new Map(held.targets.map(({ documentType, count }) => [documentType, count]));
  const kept: OfflineNumber[] = [];
  const surplus: string[] = [];
  for (const number of numbers) {
    const room = wanted.get(number.documentType) ?? 0;
    if (room > 0 && inForce(number, today)) {
      wanted.set(number.documentType, room - 1);
      kept.push(number);
    } else surplus.push(number.fiscalNumber);
  }
  return { kept: { ...held, numbers: kept }, surplus };
}

/**
 * The ticket of a sale rung offline, as the server will record it: the lines priced as the till
 * showed them, the comprobante with its stamp when it is electronic, and the moment it was rung.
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
  currency: string | null;
  changeDue: number;
  customerName: string | null;
  customerTaxId?: string | null;
  number: OfflineNumber;
  issuedAt: string;
  /** What an electronic one prints; null on a pre-printed one. */
  stamp?: FiscalStamp | null;
}): PosSale {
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
    customerTaxId: input.customerTaxId ?? null,
    payments: input.payments,
    amountTendered: sumInCurrency(input.payments.map((payment) => payment.amount), input.currency),
    changeDue: input.changeDue,
    status: 'PAID',
    fiscalNumber: input.number.fiscalNumber,
    fiscalDocumentType: input.number.documentType,
    fiscalStamp: input.stamp ?? null,
    offline: true,
    createdAt: input.issuedAt,
  };
}
