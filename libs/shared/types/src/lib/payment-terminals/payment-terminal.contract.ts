import { containsCardData } from './card-data.contract';

/**
 * Card payment terminals at the till (doc 15, V6b).
 *
 * The till drives the terminal (Verifone, Ingenico or PAX) through one contract — sale, void, refund,
 * batch close, status — whatever the brand speaks underneath. A card payment exists for the sale only
 * once the terminal approved it; what the till hands the server is the approval below, which holds no
 * card data (see `card-data.contract.ts`).
 *
 * The brand protocols follow each manufacturer's published integration (ECR) interface. Which one a
 * terminal answers depends on the payment application the acquirer loads on it: certification with
 * the local acquirer is required before a real terminal takes real cards (verificar con el
 * adquirente local).
 */
export const PAYMENT_TERMINAL_BRANDS = ['VERIFONE', 'INGENICO', 'PAX'] as const;
export type PaymentTerminalBrand = (typeof PAYMENT_TERMINAL_BRANDS)[number];

export function isPaymentTerminalBrand(value: unknown): value is PaymentTerminalBrand {
  return typeof value === 'string' && (PAYMENT_TERMINAL_BRANDS as readonly string[]).includes(value);
}

export const CARD_SCHEMES = ['VISA', 'MASTERCARD', 'AMEX', 'DISCOVER', 'DINERS', 'JCB', 'UNIONPAY', 'OTHER'] as const;
export type CardScheme = (typeof CARD_SCHEMES)[number];

/** How the card reached the terminal. */
export const CARD_ENTRY_MODES = ['CHIP', 'CONTACTLESS', 'SWIPE', 'FALLBACK', 'MANUAL', 'UNKNOWN'] as const;
export type CardEntryMode = (typeof CARD_ENTRY_MODES)[number];

/** What a card movement did: charged the customer, cancelled a charge, or gave money back. */
export const CARD_TRANSACTION_KINDS = ['SALE', 'VOID', 'REFUND'] as const;
export type CardTransactionKind = (typeof CARD_TRANSACTION_KINDS)[number];

/**
 * A terminal's approval, as the till keeps it and the server records it. Everything a receipt, a
 * reconciliation with the acquirer's statement or a later void needs; nothing that identifies the
 * card beyond its last four digits.
 */
export interface CardAuthorization {
  brand: PaymentTerminalBrand;
  /** The terminal's own id for the transaction (its invoice, trace or `CTROUTD` number). */
  terminalTransactionId: string;
  /** The issuer's approval code. */
  authorizationCode: string;
  last4: string;
  scheme: CardScheme;
  entryMode: CardEntryMode;
  /** The acquirer's reference (RRN), when the terminal reports it. */
  acquirerReference?: string | null;
  /** The terminal's batch the transaction fell in, when it reports it. */
  batchNumber?: string | null;
  /** The terminal's serial number or id, when it reports it: which terminal, in a shop with several. */
  terminalSerial?: string | null;
}

/** The shapes the fields of an approval must have: short, printable, and never card data. */
export const CARD_AUTHORIZATION_PATTERNS = Object.freeze({
  terminalTransactionId: /^[A-Za-z0-9._:-]{1,40}$/,
  authorizationCode: /^[A-Za-z0-9]{1,12}$/,
  last4: /^\d{4}$/,
  acquirerReference: /^[A-Za-z0-9._:-]{1,40}$/,
  batchNumber: /^[A-Za-z0-9]{1,12}$/,
  terminalSerial: /^[A-Za-z0-9._:-]{1,40}$/,
});

export type CardAuthorizationProblem =
  | 'invalid_brand'
  | 'invalid_transaction_id'
  | 'invalid_authorization_code'
  | 'invalid_last4'
  | 'invalid_scheme'
  | 'invalid_entry_mode'
  | 'invalid_acquirer_reference'
  | 'invalid_batch_number'
  | 'invalid_terminal_serial'
  | 'card_data_forbidden';

/** What is wrong with an approval, or null when it can be kept. */
export function cardAuthorizationProblem(auth: CardAuthorization): CardAuthorizationProblem | null {
  const optional = (value: string | null | undefined, pattern: RegExp) => value === null || value === undefined || pattern.test(value);
  if (!isPaymentTerminalBrand(auth.brand)) return 'invalid_brand';
  if (!CARD_AUTHORIZATION_PATTERNS.terminalTransactionId.test(auth.terminalTransactionId ?? '')) return 'invalid_transaction_id';
  if (!CARD_AUTHORIZATION_PATTERNS.authorizationCode.test(auth.authorizationCode ?? '')) return 'invalid_authorization_code';
  if (!CARD_AUTHORIZATION_PATTERNS.last4.test(auth.last4 ?? '')) return 'invalid_last4';
  if (!(CARD_SCHEMES as readonly string[]).includes(auth.scheme)) return 'invalid_scheme';
  if (!(CARD_ENTRY_MODES as readonly string[]).includes(auth.entryMode)) return 'invalid_entry_mode';
  if (!optional(auth.acquirerReference, CARD_AUTHORIZATION_PATTERNS.acquirerReference)) return 'invalid_acquirer_reference';
  if (!optional(auth.batchNumber, CARD_AUTHORIZATION_PATTERNS.batchNumber)) return 'invalid_batch_number';
  if (!optional(auth.terminalSerial, CARD_AUTHORIZATION_PATTERNS.terminalSerial)) return 'invalid_terminal_serial';
  // A reference field long enough to hold a card number must not hold one.
  const texts = [auth.terminalTransactionId, auth.acquirerReference, auth.terminalSerial];
  if (texts.some((text) => containsCardData(text))) return 'card_data_forbidden';
  return null;
}

/**
 * The card's scheme from what a terminal calls it (`VISA`, `Visa Credit`, `MC`, `M/C`,
 * `MasterCard Debit`, `AMEX`, `DCI`, `CUP` …), or, with no name, from the card's first digits when
 * the terminal reports them (BIN ranges per ISO/IEC 7812 and the schemes' published ranges).
 */
export function cardSchemeOf(name: string | null | undefined, leadingDigits?: string | null): CardScheme {
  const label = (name ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (label) {
    if (label.startsWith('VISA') || label === 'VI') return 'VISA';
    if (label.startsWith('MASTER') || label === 'MC' || label.startsWith('MAESTRO')) return 'MASTERCARD';
    if (label.startsWith('AMEX') || label.startsWith('AMERICANEXPRESS') || label === 'AX') return 'AMEX';
    if (label.startsWith('DISC')) return 'DISCOVER';
    if (label.startsWith('DINERS') || label === 'DCI' || label === 'DC') return 'DINERS';
    if (label.startsWith('JCB')) return 'JCB';
    if (label.startsWith('UNION') || label === 'CUP' || label === 'UP') return 'UNIONPAY';
  }
  const digits = (leadingDigits ?? '').replace(/\D/g, '');
  if (digits.length >= 2) {
    const two = Number(digits.slice(0, 2));
    const four = Number(digits.slice(0, 4));
    if (digits.startsWith('4')) return 'VISA';
    if ((two >= 51 && two <= 55) || (four >= 2221 && four <= 2720)) return 'MASTERCARD';
    if (two === 34 || two === 37) return 'AMEX';
    if (digits.startsWith('6011') || two === 65) return 'DISCOVER';
    if (two === 36 || two === 38 || (two === 30 && digits.length >= 3)) return 'DINERS';
    if (four >= 3528 && four <= 3589) return 'JCB';
    if (two === 62) return 'UNIONPAY';
  }
  return 'OTHER';
}

/** Totals of a terminal's batch, as the terminal reports them when it closes it. */
export interface CardBatchTotals {
  brand: PaymentTerminalBrand;
  batchNumber: string;
  salesCount: number;
  /** Sales net of voids, in the currency's major unit (two decimals). */
  salesTotal: number;
  refundsCount: number;
  refundsTotal: number;
  terminalSerial?: string | null;
}

/** Minor units (cents) to the major unit, and back, without floating-point drift. */
export function toMinorUnits(amount: number): number {
  return Math.round(Number(amount) * 100);
}

export function fromMinorUnits(minor: number): number {
  return Math.round(minor) / 100;
}
