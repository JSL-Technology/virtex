import type { VendorBillQuoteRequest } from '../../../core/services/accounts-payable';
import { minorUnitsFor, roundToCurrency, roundTyped } from '@virtex/shared/types';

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
  nature: 'GOODS' | 'SERVICES';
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.date ?? '')) return null;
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
  // In the bill's currency's minor units, as the server rounds them (ARQ-05); two decimals until
  // the currency is known.
  const currency = value.currencyCode ?? '';
  const round = (amount: number) => roundToCurrency(amount, currency);
  const totals = value.lines.map((line) => lineTotal(line, currency));
  const subtotal = round(totals.reduce((sum, total) => sum + total, 0));
  const taxAmount = round(
    taxIsTyped(value) ? (stated.taxAmount ?? 0) : totals.reduce((sum, total, index) => sum + round(total * (value.lines[index].taxRate ?? 0)), 0),
  );
  const withheld = round((stated.taxWithheld ?? suggested.taxWithheld) + (stated.incomeTaxWithheld ?? suggested.incomeTaxWithheld));
  const total = round(subtotal + taxAmount + (stated.exciseAmount ?? 0) + (stated.otherTaxes ?? 0) + (stated.serviceCharge ?? 0));
  return { subtotal, taxAmount, withheld, total, payable: round(total - withheld) };
}

/** A line's amount, rounded to `currency`'s minor units as the server rounds it. */
export function lineTotal(line: Pick<BillLineValue, 'quantity' | 'unitPrice'>, currency = ''): number {
  return roundToCurrency(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0), currency);
}

/** The smallest amount `currency` writes: 0.01 for most, 1 for a currency without minor units. */
export function minorUnitOf(currency = ''): number {
  return 10 ** -minorUnitsFor(currency);
}

/**
 * The one rate that explains a document's tax, when the document states its tax and not its lines'
 * rates: 180 on 1,000 is 18 % on every line. Null when no single rate gives it — a mix of taxed and
 * exempt lines, which only a person can tell apart.
 */
export function uniformRateOf(lineTotals: readonly number[], taxAmount: number, rates: readonly number[], currency = ''): number | null {
  if (lineTotals.length === 0 || lineTotals.every((total) => total === 0)) return null;
  const tolerance = lineTotals.length * minorUnitOf(currency) + 1e-9;
  const matching = rates.filter((rate) => {
    const tax = lineTotals.reduce((sum, total) => sum + roundToCurrency(total * rate, currency), 0);
    return Math.abs(tax - taxAmount) <= tolerance;
  });
  return matching.length === 1 ? matching[0] : null;
}

export function round2(value: number): number {
  return roundTyped(value);
}

/** A figure as typed: undefined when empty or not a number, never negative. */
function amount(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : undefined;
}
