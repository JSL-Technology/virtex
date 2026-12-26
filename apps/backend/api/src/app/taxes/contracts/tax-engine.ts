import { taxSchemeFor } from '../../markets';
import {
  ComputedDocument,
  ComputedExcise,
  ComputedLine,
  DocumentTaxInput,
  TaxTreatment,
} from '../../contracts/tax-calculation/tax-calculation.contract';
import { allocate, roundToCurrency, sumInCurrency } from '../../common/money';
import { BadRequestError } from '../../i18n/localized.exception';

/**
 * Re-exported so the fiscal components that already import it from here keep working. The
 * implementation is `common/money.ts`, which is the single rounding authority in the backend —
 * this file used to carry a second one with a different tie-breaking rule from the ledger's.
 */
export { roundToCurrency };

/**
 * The arithmetic of a document's tax, in one place — sales and purchases alike (ARQ-05: it lived in
 * Invoices, where Purchasing could not reach it). The types are the contract's
 * (`contracts/tax-calculation`); this is the one implementation.
 *
 * Originally the arithmetic of a sales document:
 *
 * ## Why this replaces the previous `tax-engine.ts`
 *
 * The old engine did one thing: reject a line whose tax rate was not one the country levies. That
 * left three real defects standing.
 *
 * 1. **The rate still came from the client.** Checking a rate against a list cannot tell an exempt
 *    book from an evasive zero on a taxable good. The rate is now derived from the catalogue and
 *    the request may only select among treatments the item allows.
 * 2. **It knew nothing about the Dominican reduced rate.** The market's tax scheme lists 18 % and
 *    0 %, so a 16 % line — the rate the DGII's own `ITBIS2` bucket exists for, and which the e-CF
 *    builder already knew how to emit — was rejected. The scheme now carries every rate the regime
 *    levies, and the two components agree because they read the same table.
 * 3. **Nothing was rounded until the end.** The invoice accumulated `lineTotal * rate` in floating
 *    point while the e-CF rounded per bucket, so the document total and the transmitted total could
 *    differ by cents. Here every line is rounded to the currency's minor units first and the
 *    document is the sum of rounded lines — which is also how the DGII validates a comprobante.
 *
 * Everything is pure: no repository, no request, no clock. That is what makes it testable, and the
 * fiscal arithmetic is exactly the part that must be.
 */

const EPSILON = 1e-6;

/**
 * Rates the country's regime levies, as fractions, or null when the market's base is sub-national
 * and cannot be constrained (United States, Brazil).
 *
 * `tenantRates` are the rows of the tenant's own tax catalogue, which is seeded from this table at
 * provisioning and editable afterwards. Both are consulted: the catalogue was the tenant's only
 * way to express a rate — a reduced rate for a specific good, a rate decreed between releases —
 * and nothing in the calculation path read it, so a rate a tenant had deliberately configured was
 * rejected as one its country does not levy. Two sources of truth for the same fact, and the one
 * the tenant maintained was the dead one.
 */
export function allowedTaxFractions(
  countryCode: string | null | undefined,
  tenantRates: readonly number[] = [],
  statutoryRates?: readonly number[] | null,
): number[] | null {
  const scheme = taxSchemeFor(countryCode);
  const fromScheme =
    statutoryRates !== undefined
      ? statutoryRates === null || scheme?.configurationRequired
        ? null
        : [...statutoryRates]
      : scheme && !scheme.configurationRequired && scheme.taxes.length > 0
        ? scheme.taxes.map((t) => t.rate / 100)
        : null;

  // A market whose base is sub-national constrains nothing on its own; if the tenant has stated
  // its own rates, those are the constraint.
  if (!fromScheme) return tenantRates.length > 0 ? [...tenantRates] : null;

  // Each rate once: the national table holds 0 % twice in markets that tell exempt from zero-rated
  // apart, and a refusal listing «0%, 18%, 16%, 0%» reads as a mistake.
  const combined: number[] = [];
  for (const rate of [...fromScheme, ...tenantRates]) {
    if (!combined.some((known) => Math.abs(known - rate) < EPSILON)) combined.push(rate);
  }
  return combined;
}

/**
 * Reject a rate neither the regime nor the tenant's catalogue carries.
 *
 * Still worth doing even though the rate comes from the catalogue: a catalogue entry can be
 * edited, and an item carrying 17 % ITBIS would be transmitted to the DGII and rejected there
 * instead of here.
 */
export function assertAllowedTaxRate(
  countryCode: string | null | undefined,
  requestedFraction: number,
  tenantRates: readonly number[] = [],
  statutoryRates?: readonly number[] | null,
  taxDate?: string,
): void {
  const allowed = allowedTaxFractions(countryCode, tenantRates, statutoryRates);
  if (!allowed) return;
  if (allowed.some((rate) => Math.abs(rate - requestedFraction) < EPSILON)) return;
  if (allowed.length === 0) {
    // A date before every period recorded: there is no rate to validate against, so none is
    // assumed (SP-03). The platform records the rate of that period, or the tenant states its own.
    throw new BadRequestError('invoices.no_tax_rate_in_force_on_date', {
      countryCode: countryCode ?? '—',
      date: taxDate ?? '—',
    });
  }

  const list = allowed.map((rate) => `${(rate * 100).toFixed(2).replace(/\.00$/, '')}%`).join(', ');
  // A key, like every other refusal in this module. This one was a Spanish sentence built in the
  // service and thrown as a bare `BadRequestException`, so a reader in another language got
  // Spanish and the i18n coverage check could not see it.
  throw new BadRequestError('invoices.tax_rate_rate_not_valid_country', {
    rate: `${(requestedFraction * 100).toFixed(2)}%`,
    countryCode: countryCode ?? '—',
    allowed: list,
  });
}

/**
 * Compute a whole sales document.
 *
 * Rounding rule, stated once because every downstream component depends on it: each line's
 * discount, base, tax and excise are rounded to the currency's minor units, and every total is the
 * sum of already-rounded parts. No total is ever computed from unrounded intermediates, which is
 * what guarantees that the printed document, the ledger entry, the QR code and the transmitted XML
 * all carry the same number.
 *
 * Two passes, because the document discount reduces the tax base. The first computes each line's
 * base before it; the discount is then rounded once at document level and allocated across the
 * lines by largest remainder, so the shares sum back to it exactly; the second charges tax and
 * excise on `subtotal − share`. Doing it in one pass is what produced tax on an undiscounted base.
 */
export function computeDocument(input: DocumentTaxInput): ComputedDocument {
  const currency = input.currencyCode;
  const round = (value: number) => roundToCurrency(value, currency);
  const sum = (values: readonly number[]) => sumInCurrency(values, currency);

  // ── Pass 1: line bases, before the document discount ──────────────────────
  const bases = input.lines.map((line) => {
    assertFinitePositive(line.quantity, 'La cantidad');
    assertFiniteNonNegative(line.unitPrice, 'El precio unitario');

    const discountRate = line.discountRate ?? 0;
    if (discountRate < 0 || discountRate >= 1) {
      throw new BadRequestError('invoices.line_discount_must_between_100_exclusive');
    }

    const effectiveRate = line.taxTreatment === TaxTreatment.TAXED ? line.taxRate : 0;
    if (effectiveRate < 0 || effectiveRate > 1) {
      throw new BadRequestError('invoices.tax_rate_must_expressed_fraction_between');
    }
    assertAllowedTaxRate(input.countryCode, effectiveRate, input.tenantTaxRates, input.statutoryTaxRates, input.taxDate);

    const exciseRate = line.exciseRate ?? 0;
    if (exciseRate < 0 || exciseRate > 1) {
      throw new BadRequestError('invoices.tax_rate_must_expressed_fraction_between');
    }
    const exciseUnitAmount = line.exciseUnitAmount ?? 0;
    if (!Number.isFinite(exciseUnitAmount) || exciseUnitAmount < 0) {
      throw new BadRequestError('invoices.fixed_tax_amount_invalid');
    }
    const components = line.exciseComponents ?? null;
    if (components) {
      if (exciseRate > 0 || exciseUnitAmount > 0) {
        throw new BadRequestError('invoices.excise_components_and_rates_exclusive');
      }
      for (const component of components) {
        if (!Number.isFinite(component.rateOnBase) || component.rateOnBase < 0 || component.rateOnBase > 1) {
          throw new BadRequestError('invoices.tax_rate_must_expressed_fraction_between');
        }
        if (!Number.isFinite(component.perUnitAmount) || component.perUnitAmount < 0) {
          throw new BadRequestError('invoices.fixed_tax_amount_invalid');
        }
      }
    }

    const gross = round(line.quantity * line.unitPrice);
    const discountAmount = round(gross * discountRate);
    const lineSubtotal = round(gross - discountAmount);

    return { line, gross, discountAmount, lineSubtotal, effectiveRate, exciseRate, exciseUnitAmount, components };
  });

  const subtotal = sum(bases.map((base) => base.lineSubtotal));

  // ── The document discount, prorated over the lines ────────────────────────
  //
  // Rounded once at document level and then allocated by largest remainder, so the parts sum back
  // to it exactly. Rounding each line's share independently leaves a residue of a minor unit or
  // two, and dropping it makes the invoice total stop matching the sum of its lines.
  const documentDiscountRate = input.documentDiscountRate ?? 0;
  if (documentDiscountRate < 0 || documentDiscountRate >= 1) {
    throw new BadRequestError('invoices.document_discount_must_between_100_exclusive');
  }
  const discountTotal = round(subtotal * documentDiscountRate);
  const documentDiscountShares = allocate(
    discountTotal,
    bases.map((base) => base.lineSubtotal),
    currency,
  );

  // ── Pass 2: tax on the discounted base ────────────────────────────────────
  const lines: ComputedLine[] = bases.map((base, index) => {
    const documentDiscountAmount = documentDiscountShares[index];
    const taxableBase = round(base.lineSubtotal - documentDiscountAmount);
    // The ad-valorem part on the discounted base; the specific part on the quantity, which no
    // discount on the price reduces. Each excise the market computed by code is rounded on its own,
    // as the authority totals them by code.
    const excises: ComputedExcise[] = (base.components ?? [])
      .map((component) => ({
        code: component.code,
        printedRate: component.printedRate,
        amount: round(taxableBase * component.rateOnBase + base.line.quantity * component.perUnitAmount),
        inConsumptionTaxBase: component.inConsumptionTaxBase,
      }))
      .filter((excise) => excise.amount > 0);
    const exciseAmount = base.components
      ? sum(excises.map((excise) => excise.amount))
      : round(taxableBase * base.exciseRate + base.line.quantity * base.exciseUnitAmount);
    // The tenant's own excise is part of the base the consumption tax is charged on; a market's,
    // only where the market says so (the DGII: codes 006–039 inside, 001–005 outside).
    const exciseInTaxBase = base.components
      ? sum(excises.filter((excise) => excise.inConsumptionTaxBase).map((excise) => excise.amount))
      : exciseAmount;
    const taxAmount = round((taxableBase + exciseInTaxBase) * base.effectiveRate);

    return {
      gross: base.gross,
      discountAmount: base.discountAmount,
      subtotal: base.lineSubtotal,
      documentDiscountAmount,
      taxableBase,
      taxAmount,
      exciseAmount,
      exciseInTaxBase,
      excises,
      taxRate: base.effectiveRate,
      taxTreatment: base.line.taxTreatment,
      isService: base.line.isService,
    };
  });

  const isTaxed = (line: ComputedLine) =>
    line.taxTreatment === TaxTreatment.TAXED && line.taxRate > 0;

  const tax = sum(lines.map((line) => line.taxAmount));
  const excise = sum(lines.map((line) => line.exciseAmount));
  const taxedTotal = sum(lines.filter(isTaxed).map((line) => line.taxableBase));
  const exemptTotal = sum(
    lines.filter((line) => !isTaxed(line)).map((line) => line.taxableBase),
  );
  const servicesTotal = sum(
    lines.filter((line) => line.isService).map((line) => line.taxableBase),
  );
  const goodsTotal = sum(
    lines.filter((line) => !line.isService).map((line) => line.taxableBase),
  );

  const netOfDiscount = round(subtotal - discountTotal);

  const serviceChargeRate = input.serviceChargeRate ?? 0;
  if (serviceChargeRate < 0 || serviceChargeRate > 0.5) {
    throw new BadRequestError('invoices.statutory_service_charge_must_between_50');
  }
  // The service charge is levied on the amount actually billed for goods and services, never on the
  // tax, and it is itself outside the tax base.
  const serviceCharge = round(netOfDiscount * serviceChargeRate);

  const taxWithholdingRate = input.taxWithholdingRate ?? 0;
  const incomeTaxWithholdingRate = input.incomeTaxWithholdingRate ?? 0;
  assertRateBetweenZeroAndOne(taxWithholdingRate, 'La retención de impuesto');
  assertRateBetweenZeroAndOne(incomeTaxWithholdingRate, 'La retención de renta');

  const taxWithheld = round(tax * taxWithholdingRate);
  const incomeTaxWithheld = round(netOfDiscount * incomeTaxWithholdingRate);

  const total = round(netOfDiscount + tax + excise + serviceCharge);
  const netReceivable = round(total - taxWithheld - incomeTaxWithheld);

  return {
    lines,
    subtotal,
    discountTotal,
    taxedTotal,
    exemptTotal,
    goodsTotal,
    servicesTotal,
    tax,
    excise,
    serviceCharge,
    taxWithheld,
    incomeTaxWithheld,
    total,
    netReceivable,
  };
}

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new BadRequestError('invoices.label_must_number_greater_than_zero', { label });
  }
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new BadRequestError('invoices.label_must_number_greater_than_equal', { label });
  }
}

function assertRateBetweenZeroAndOne(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new BadRequestError('invoices.label_must_expressed_fraction_between', { label });
  }
}

export type { ComputedDocument, ComputedExcise, ComputedLine, DocumentTaxInput, ExciseComponentInput, TaxableLineInput } from '../../contracts/tax-calculation/tax-calculation.contract';
