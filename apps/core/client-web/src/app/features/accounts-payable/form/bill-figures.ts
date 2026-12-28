import type { VendorBillQuoteRequest } from '../../../core/services/accounts-payable';
import { isIsoDate } from '@virtex/shared/formats';
import { roundTyped, sumInCurrency, toMinorUnits, type TypedLine, typedDocumentAmounts } from '@virtex/shared/money';
import type { VendorBillLineNatureValue } from '@virtex/shared/types';

/** The parts of the bill form its figures depend on, as the form holds them. */
export interface BillFormValue {
  vendorId: string;
  issuer: 'SUPPLIER' | 'COMPANY';
  selfIssuedDocumentType: string;
  supplierFiscalNumber: string;
  date: string;
  currencyCode: string;
  taxStated: boolean;
  taxAmount: number | null;
  taxOverrideReason: string;
  taxToCost: number | null;
  taxProportional: number | null;
  withholdingStated: boolean;
  taxWithheld: number | null;
  incomeTaxWithheld: number | null;
  withholdingOverrideReason: string;
  exciseAmount: number | null;
  otherTaxes: number | null;
  serviceCharge: number | null;
  lines: BillLineValue[];
}

export interface BillLineValue {
  quantity: number | null;
  unitPrice: number | null;
  productId: string;
  nature: VendorBillLineNatureValue;
  taxRate: number | null;
}

/** The figures a person states instead of the ones the server computes; absent, the server computes them. */
export type StatedFigures = Pick<
  VendorBillQuoteRequest,
  | 'taxAmount'
  | 'taxOverrideReason'
  | 'taxToCost'
  | 'taxProportional'
  | 'taxWithheld'
  | 'incomeTaxWithheld'
  | 'withholdingOverrideReason'
  | 'exciseAmount'
  | 'otherTaxes'
  | 'serviceCharge'
>;

/** The document the company issues itself, or null while the supplier issues theirs. */
export function selfIssuedTypeOf(value: Pick<BillFormValue, 'issuer' | 'selfIssuedDocumentType'>): string | null {
  return value.issuer === 'COMPANY' && value.selfIssuedDocumentType ? value.selfIssuedDocumentType : null;
}

/** Whether the bill's tax is typed as one figure: no line says its rate, or somebody corrected what they add up to. */
export function taxIsTyped(value: Pick<BillFormValue, 'issuer' | 'taxStated' | 'lines'>): boolean {
  if (value.issuer === 'COMPANY') return false;
  return value.taxStated || !value.lines.some((line) => line.taxRate !== null);
}

/**
 * What the form states of the bill's figures — and nothing it does not.
 *
 * It used to send every one of them, zero when nobody had typed anything. The server read
 * `taxWithheld: 0` as what it says, a withholding of zero, and refused the bill for lacking the
 * reason of an exception nobody had meant to make (QA-10). A figure is now sent when a person took
 * it over, and otherwise left for the server to compute.
 */
export function statedFigures(value: BillFormValue, withholdingApplies: boolean): StatedFigures {
  // A document of the company's own declares each line's tax and nothing else.
  const own = value.issuer === 'COMPANY';
  const levies = own
    ? { exciseAmount: 0, otherTaxes: 0, serviceCharge: 0 }
    : { exciseAmount: amount(value.exciseAmount) ?? 0, otherTaxes: amount(value.otherTaxes) ?? 0, serviceCharge: amount(value.serviceCharge) ?? 0 };
  return {
    ...levies,
    // How the company treats the tax, not what the document says of it: the same whoever issued it.
    taxToCost: amount(value.taxToCost) ?? 0,
    taxProportional: amount(value.taxProportional) ?? 0,
    ...(taxIsTyped(value) ? { taxAmount: amount(value.taxAmount), taxOverrideReason: value.taxOverrideReason?.trim() || undefined } : {}),
    ...(withholdingApplies && value.withholdingStated
      ? {
          taxWithheld: amount(value.taxWithheld) ?? 0,
          incomeTaxWithheld: amount(value.incomeTaxWithheld) ?? 0,
          withholdingOverrideReason: value.withholdingOverrideReason?.trim() || undefined,
        }
      : {}),
  };
}

/**
 * The question to put to the server for a bill as typed so far, or null while there is no date: the
 * rates and regimes are the ones in force on it. A half-typed figure counts as zero.
 */
export function quoteRequestOf(
  value: BillFormValue,
  fiscalAttributes: Record<string, string> | undefined,
  withholdingApplies: boolean,
): VendorBillQuoteRequest | null {
  if (!isIsoDate(value.date)) return null;
  const own = selfIssuedTypeOf(value);
  return {
    date: value.date,
    vendorId: value.vendorId || undefined,
    currencyCode: value.currencyCode || undefined,
    selfIssuedDocumentType: own ?? undefined,
    supplierFiscalNumber: (value.issuer === 'SUPPLIER' && value.supplierFiscalNumber?.trim()) || undefined,
    fiscalAttributes,
    lines: value.lines.map((line) => ({
      quantity: amount(line.quantity) ?? 0,
      unitPrice: amount(line.unitPrice) ?? 0,
      productId: line.productId || undefined,
      nature: line.productId ? undefined : line.nature,
      taxRate: line.taxRate ?? undefined,
    })),
    ...statedFigures(value, withholdingApplies),
  };
}

export interface BillTotals {
  subtotal: number;
  taxAmount: number;
  withheld: number;
  payable: number;
  total: number;
}

/**
 * The totals to show while the server's answer to the last keystroke is on its way: the lines as
 * typed, and the withholding it last gave. Shown, never sent — the bill is recorded with the server's.
 */
export function estimatedTotals(value: BillFormValue, stated: StatedFigures, suggested: { taxWithheld: number; incomeTaxWithheld: number }): BillTotals {
  const currency = value.currencyCode;
  const sum = (...amounts: Array<number | undefined>) => sumInCurrency(amounts.map((amount) => roundTyped(amount)), currency);
  const { subtotal, tax } = typedDocumentAmounts(value.lines, currency);
  const taxAmount = taxIsTyped(value) ? sum(stated.taxAmount) : tax;
  const withheld = sum(stated.taxWithheld ?? suggested.taxWithheld, stated.incomeTaxWithheld ?? suggested.incomeTaxWithheld);
  const total = sum(subtotal, taxAmount, stated.exciseAmount, stated.otherTaxes, stated.serviceCharge);
  return { subtotal, taxAmount, withheld, total, payable: sum(total, -withheld) };
}

/**
 * The one rate that explains a document's tax, when the document states its tax and not its lines'
 * rates: 180 on 1,000 is 18 % on every line. Null when no single rate gives it — a mix of taxed and
 * exempt lines, which only a person can tell apart.
 */
export function uniformRateOf(lines: readonly TypedLine[], taxAmount: number, rates: readonly number[], currencyCode: string | null): number | null {
  if (typedDocumentAmounts(lines, currencyCode).subtotal === 0) return null;
  const matching = rates.filter((rate) => taxGap(lines.map((line) => ({ ...line, taxRate: rate })), taxAmount, currencyCode).withinRounding);
  return matching.length === 1 ? matching[0] : null;
}

/** How far the tax a document states is from the one its lines' rates give. */
export function taxGap(lines: readonly TypedLine[], taxAmount: number, currencyCode: string | null): { exact: boolean; withinRounding: boolean } {
  const gap = Math.abs(toMinorUnits(typedDocumentAmounts(lines, currencyCode).tax, currencyCode) - toMinorUnits(roundTyped(taxAmount), currencyCode));
  // Each line may have rounded its last decimal the other way.
  return { exact: gap === 0, withinRounding: gap <= lines.length };
}

/** A figure as typed: undefined when empty or not a number, never negative. */
function amount(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : undefined;
}
