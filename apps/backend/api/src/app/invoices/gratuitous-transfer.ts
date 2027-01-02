import type { MarketGratuitousTransfer } from '../markets';
import { gratuitousTransferOf } from '../markets';
import { BadRequestError } from '../i18n/localized.exception';
import { roundToCurrency, toMinorUnits } from '../common/money';
import type { CreateInvoiceDto } from './dto/create-invoice.dto';
import type { InvoiceConsideration } from './entities/invoice.entity';
import type { ResolvedWithholding } from '../contracts/withholding/withholding.contract';

/**
 * The rules of a delivery free of charge (audit 2026-12-13, F-07), in one place: what the request
 * may carry, which documents may carry it, and the least value its goods may be stated at.
 *
 * The market decides whether one exists at all (`MarketDocuments.gratuitousTransfer`); this module
 * decides nothing a market has not stated, and refuses rather than guesses where it has not.
 */

/** The market's terms for the document, or null for a sale. Refuses a gift the market does not offer. */
export function gratuitousTermsFor(
  consideration: InvoiceConsideration | null | undefined,
  countryCode: string | null,
): MarketGratuitousTransfer | null {
  if ((consideration ?? 'ONEROUS') !== 'GRATUITOUS') return null;
  const terms = gratuitousTransferOf(countryCode);
  if (!terms) throw new BadRequestError('invoices.gratuitous.not_offered', { country: countryCode ?? '' });
  return terms;
}

/**
 * What a gratuitous request may not carry, because it describes a payment there is none of: a
 * withholding (the buyer withholds from what it pays), a service charge (collected from the
 * customer for the staff), a discount (off a price nobody pays) and a payment method or a credit
 * term. Each is refused by name rather than dropped, so the caller learns its request was wrong.
 */
export function assertGratuitousRequest(dto: CreateInvoiceDto): void {
  if ((dto.taxWithholdingRate ?? 0) > 0 || (dto.incomeTaxWithholdingRate ?? 0) > 0 || dto.withholdingOverrideReason) {
    throw new BadRequestError('invoices.gratuitous.carries_withholding');
  }
  if ((dto.serviceChargeRate ?? 0) > 0) throw new BadRequestError('invoices.gratuitous.carries_service_charge');
  if ((dto.documentDiscountRate ?? 0) > 0 || dto.lineItems.some((line) => (line.discountRate ?? 0) > 0)) {
    throw new BadRequestError('invoices.gratuitous.carries_discount');
  }
  if (dto.paymentMethod || dto.paymentMethodCode) throw new BadRequestError('invoices.gratuitous.carries_payment_method');
}

/** Whether the fiscal type drawn for it may carry a delivery free of charge. */
export function assertGratuitousDocumentType(terms: MarketGratuitousTransfer, documentType: string | null): void {
  if (!documentType || !terms.documentTypes.includes(documentType)) {
    throw new BadRequestError('invoices.gratuitous.document_type_not_allowed', {
      type: documentType ?? '',
      allowed: terms.documentTypes.join(', '),
    });
  }
}

/** One stocked line, as the floor reads it: its taxable value in the document's currency, its cost in the books'. */
export interface GratuitousValuedLine {
  description: string;
  quantity: number;
  taxableBase: number;
  unitCost: number;
}

/**
 * The least value the goods may be stated at, checked against the cost the stock ledger relieved
 * at issue — not the catalogue cost copied into the draft, which may be stale by then.
 */
export function assertGratuitousValueFloor(
  terms: MarketGratuitousTransfer,
  lines: readonly GratuitousValuedLine[],
  exchangeRate: number,
  baseCurrency: string,
): void {
  if (terms.valueFloor !== 'COST') return;
  for (const line of lines) {
    const value = roundToCurrency(line.taxableBase * exchangeRate, baseCurrency);
    const cost = roundToCurrency(line.quantity * line.unitCost, baseCurrency);
    if (toMinorUnits(value, baseCurrency) < toMinorUnits(cost, baseCurrency)) {
      throw new BadRequestError('invoices.gratuitous.value_below_cost', {
        line: line.description,
        value,
        cost,
        currency: baseCurrency,
        basis: terms.legalBasis,
      });
    }
  }
}

/** What a delivery free of charge withholds: nothing, by no regime. */
export const NO_WITHHOLDING: Readonly<ResolvedWithholding> = Object.freeze({
  taxWithholdingRate: 0,
  incomeTaxWithholdingRate: 0,
  regimeCodes: [], regimes: [],
});
