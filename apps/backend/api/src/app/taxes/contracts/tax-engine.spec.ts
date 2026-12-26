import { BadRequestException } from '@nestjs/common';
import { computeDocument, assertAllowedTaxRate, roundToCurrency } from './tax-engine';
import { TaxTreatment } from '../../contracts/tax-calculation/tax-calculation.contract';

/**
 * The arithmetic of a fiscal document, tested.
 *
 * There was no test of any of this. The engine it replaces validated a tax rate and did nothing
 * else: totals were accumulated in floating point on one side of the module and rounded per bucket
 * on the other, so the invoice and the comprobante could disagree by cents with nothing to catch
 * it. Every case below is one the product actually issues.
 */
describe('tax engine', () => {
  const taxedGood = {
    quantity: 1,
    unitPrice: 1000,
    taxTreatment: TaxTreatment.TAXED,
    taxRate: 0.18,
    isService: false,
  };

  describe('the basic document', () => {
    it('computes the tax on the line base', () => {
      const doc = computeDocument({ countryCode: 'DO', currencyCode: 'DOP', lines: [taxedGood] });
      expect(doc.subtotal).toBe(1000);
      expect(doc.tax).toBe(180);
      expect(doc.total).toBe(1180);
      expect(doc.netReceivable).toBe(1180);
    });

    it('splits goods from services, because the 606/607 report them separately', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood, { ...taxedGood, unitPrice: 500, isService: true }],
      });
      expect(doc.goodsTotal).toBe(1000);
      expect(doc.servicesTotal).toBe(500);
    });

    it('splits the taxed base from the exempt one', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood, { ...taxedGood, unitPrice: 300, taxTreatment: TaxTreatment.EXEMPT, taxRate: 0 }],
      });
      expect(doc.taxedTotal).toBe(1000);
      expect(doc.exemptTotal).toBe(300);
      expect(doc.tax).toBe(180);
      expect(doc.total).toBe(1480);
    });

    it('ignores a rate on a line that is not taxed', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        // A caller sending a rate on an exempt line must not be able to tax it anyway.
        lines: [{ ...taxedGood, taxTreatment: TaxTreatment.EXEMPT, taxRate: 0.18 }],
      });
      expect(doc.tax).toBe(0);
    });
  });

  describe('rounding', () => {
    it('rounds per line, so the document equals the sum of its printed lines', () => {
      // Three lines of 10.01 at 18 %: rounded per line the tax is 1.80 × 3, and the total must be
      // the sum of what each line shows — not a figure derived from an unrounded intermediate.
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: Array.from({ length: 3 }, () => ({ ...taxedGood, unitPrice: 10.01 })),
      });
      expect(doc.subtotal).toBe(30.03);
      expect(doc.tax).toBe(5.4);
      expect(doc.total).toBe(35.43);
      expect(doc.lines.reduce((s, l) => s + l.subtotal + l.taxAmount, 0)).toBeCloseTo(doc.total, 2);
    });

    it('respects a currency with no minor units', () => {
      // Chilean pesos carry no decimals; rounding them to two produces totals the SII rejects.
      const doc = computeDocument({
        countryCode: 'CL',
        currencyCode: 'CLP',
        lines: [{ ...taxedGood, unitPrice: 1999, taxRate: 0.19 }],
      });
      expect(doc.tax).toBe(380);
      expect(Number.isInteger(doc.total)).toBe(true);
    });

    it('rounds to the currency, not to two places', () => {
      expect(roundToCurrency(1234.567, 'DOP')).toBe(1234.57);
      expect(roundToCurrency(1234.567, 'CLP')).toBe(1235);
      expect(roundToCurrency(1234.567, 'PYG')).toBe(1235);
    });
  });

  describe('discounts', () => {
    it('applies a line discount before tax', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [{ ...taxedGood, discountRate: 0.1 }],
      });
      expect(doc.subtotal).toBe(900);
      expect(doc.tax).toBe(162);
      expect(doc.total).toBe(1062);
    });

    /**
     * This test used to assert the opposite, and the assertion was the bug.
     *
     * A commercial discount granted on the document reduces the taxable base — in the Dominican
     * Republic, in Mexico, in Colombia, everywhere this product sells. Charging ITBIS on the
     * undiscounted subtotal overcharges the customer, overstates the 607, and makes the e-CF
     * unvalidatable: the DGII recomputes `ITBIS = MontoGravado × tasa`, and `MontoGravado` is the
     * base. 1 000 less 5 % is 950; 18 % of 950 is 171; the document is 1 121, not 1 130.
     */
    it('applies a document discount to the tax base, not only to the total', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood],
        documentDiscountRate: 0.05,
      });
      expect(doc.discountTotal).toBe(50);
      expect(doc.taxedTotal).toBe(950);
      expect(doc.tax).toBe(171);
      expect(doc.total).toBe(1121);
      expect(doc.lines[0].documentDiscountAmount).toBe(50);
      expect(doc.lines[0].taxableBase).toBe(950);
    });

    /**
     * The allocation has to be exact, not proportional-and-hope: three lines sharing a discount
     * that does not divide by three must still sum to the discount, or the invoice total stops
     * matching the sum of its lines and the document is internally inconsistent.
     */
    it('allocates the document discount across lines so the shares sum to it exactly', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [
          { ...taxedGood, unitPrice: 10, quantity: 1 },
          { ...taxedGood, unitPrice: 10, quantity: 1 },
          { ...taxedGood, unitPrice: 10, quantity: 1 },
        ],
        documentDiscountRate: 0.1,
      });
      expect(doc.discountTotal).toBe(3);
      const shares = doc.lines.map((line) => line.documentDiscountAmount);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(3);
      expect(doc.taxedTotal).toBe(27);
      expect(doc.tax).toBe(4.86);
    });

    /** The exempt base is net of the discount too, or the 607 splits the wrong figures. */
    it('reduces the exempt base by its share of the document discount', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood, { ...taxedGood, taxTreatment: TaxTreatment.EXEMPT, taxRate: 0 }],
        documentDiscountRate: 0.1,
      });
      expect(doc.discountTotal).toBe(200);
      expect(doc.taxedTotal).toBe(900);
      expect(doc.exemptTotal).toBe(900);
      expect(doc.tax).toBe(162);
    });

    it('refuses a discount of 100 % or more', () => {
      expect(() =>
        computeDocument({
          countryCode: 'DO',
          currencyCode: 'DOP',
          lines: [{ ...taxedGood, discountRate: 1 }],
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe('service charge and withholding', () => {
    it('adds the legal service charge outside the tax base', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood],
        serviceChargeRate: 0.1,
      });
      // 10 % of the billed amount, and the ITBIS is unchanged by it.
      expect(doc.serviceCharge).toBe(100);
      expect(doc.tax).toBe(180);
      expect(doc.total).toBe(1280);
    });

    it('reduces what the customer owes by what they withhold at source', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [taxedGood],
        taxWithholdingRate: 0.3,
        incomeTaxWithholdingRate: 0.1,
      });
      expect(doc.taxWithheld).toBe(54);
      expect(doc.incomeTaxWithheld).toBe(100);
      // The document is still worth 1180; the customer pays 1026 and remits the rest.
      expect(doc.total).toBe(1180);
      expect(doc.netReceivable).toBe(1026);
    });
  });

  describe('excise duty', () => {
    it('charges the consumption tax on the base including the excise', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [{ ...taxedGood, exciseRate: 0.1 }],
      });
      expect(doc.excise).toBe(100);
      expect(doc.tax).toBe(198);
      expect(doc.total).toBe(1298);
    });

    // FAC-TX-01: a fixed tax is an amount per unit, not a rate.
    it('charges a fixed tax per unit as excise, inside the consumption-tax base', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        // 6 bottles at 1,000 with 50 per bottle of specific excise: 300, never 50 %.
        lines: [{ ...taxedGood, quantity: 6, exciseUnitAmount: 50 }],
      });
      expect(doc.excise).toBe(300);
      expect(doc.tax).toBe(roundToCurrency((6_000 + 300) * 0.18, 'DOP'));
      expect(doc.total).toBe(6_000 + 300 + 1_134);
    });

    it('is not reduced by a price discount, and adds to an ad-valorem excise', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [{ ...taxedGood, quantity: 2, discountRate: 0.5, exciseRate: 0.1, exciseUnitAmount: 25 }],
      });
      // Base 1,000 after the discount: 100 ad valorem + 2 × 25 specific.
      expect(doc.excise).toBe(150);
    });

    it('refuses a negative amount per unit', () => {
      expect(() =>
        computeDocument({ countryCode: 'DO', currencyCode: 'DOP', lines: [{ ...taxedGood, exciseUnitAmount: -5 }] }),
      ).toThrow(expect.objectContaining({ messageKey: 'invoices.fixed_tax_amount_invalid' }));
    });
  });

  describe('rate validation', () => {
    it('accepts every rate the Dominican regime levies, including the reduced one', () => {
      expect(() => assertAllowedTaxRate('DO', 0.18)).not.toThrow();
      // 16 % is the rate the DGII's own ITBIS2 bucket exists for. Rejecting it meant the validator
      // and the comprobante builder disagreed about the same regime.
      expect(() => assertAllowedTaxRate('DO', 0.16)).not.toThrow();
      expect(() => assertAllowedTaxRate('DO', 0)).not.toThrow();
    });

    it('rejects a rate the regime does not levy', () => {
      // A localized refusal, not a Spanish sentence built in the service and thrown as a bare
      // `BadRequestException`: a reader in another language got Spanish, and the i18n coverage
      // check could not see the string at all.
      expect(() => assertAllowedTaxRate('DO', 0.21)).toThrow(
        expect.objectContaining({ messageKey: 'invoices.tax_rate_rate_not_valid_country' }),
      );
    });

    it("accepts a rate from the tenant's own catalogue", () => {
      // The catalogue is seeded from the country's table and editable afterwards — it is how a
      // tenant states a reduced rate for a specific good, or absorbs a rate decreed between
      // releases. Nothing in the calculation path read it, so a rate the tenant had deliberately
      // configured was refused as one its country does not levy: two sources of truth for the
      // same fact, and the maintained one was the dead one.
      expect(() => assertAllowedTaxRate('DO', 0.12, [0.12])).not.toThrow();
      // And it does not open the gate: a rate in neither place is still refused.
      expect(() => assertAllowedTaxRate('DO', 0.21, [0.12])).toThrow();
      // The country's own rates keep working beside it.
      expect(() => assertAllowedTaxRate('DO', 0.18, [0.12])).not.toThrow();
    });

    it("constrains a sub-national market once the tenant states its own rates", () => {
      // Nothing to constrain by default, because no national rate exists. Once the tenant has
      // configured what it charges, a rate outside that is a mistake worth catching.
      expect(() => assertAllowedTaxRate('US', 0.0825, [])).not.toThrow();
      expect(() => assertAllowedTaxRate('US', 0.0825, [0.0825, 0.06])).not.toThrow();
      expect(() => assertAllowedTaxRate('US', 0.5, [0.0825, 0.06])).toThrow();
    });

    it('does not constrain a market whose base is sub-national', () => {
      // Sales tax in the United States is set by state, county and city; no national rate exists.
      expect(() => assertAllowedTaxRate('US', 0.0825)).not.toThrow();
      expect(() => assertAllowedTaxRate('BR', 0.17)).not.toThrow();
    });

    it('accepts each market its own rates', () => {
      expect(() => assertAllowedTaxRate('MX', 0.16)).not.toThrow();
      expect(() => assertAllowedTaxRate('MX', 0.08)).not.toThrow();
      expect(() => assertAllowedTaxRate('AR', 0.105)).not.toThrow();
      expect(() => assertAllowedTaxRate('MX', 0.18)).toThrow(BadRequestException);
    });
  });

  describe('input validation', () => {
    it('refuses a non-positive quantity', () => {
      expect(() =>
        computeDocument({ countryCode: 'DO', currencyCode: 'DOP', lines: [{ ...taxedGood, quantity: 0 }] }),
      ).toThrow(BadRequestException);
    });

    it('refuses a negative price', () => {
      expect(() =>
        computeDocument({ countryCode: 'DO', currencyCode: 'DOP', lines: [{ ...taxedGood, unitPrice: -1 }] }),
      ).toThrow(BadRequestException);
    });

    it('accepts a fractional quantity', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [{ ...taxedGood, quantity: 1.5 }],
      });
      expect(doc.subtotal).toBe(1500);
    });
  });

  describe('excises the market computes by code (N-03)', () => {
    const insc = { code: '023', printedRate: 10, rateOnBase: 0, perUnitAmount: 100, inConsumptionTaxBase: true };
    const outside = { code: '004', printedRate: 10, rateOnBase: 0.1, perUnitAmount: 0, inConsumptionTaxBase: false };

    it('charges the consumption tax on the excises inside its base only', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        lines: [{ ...taxedGood, exciseComponents: [insc, outside] }],
      });
      const line = doc.lines[0];
      expect(line.excises).toEqual([
        { code: '023', printedRate: 10, amount: 100, inConsumptionTaxBase: true },
        { code: '004', printedRate: 10, amount: 100, inConsumptionTaxBase: false },
      ]);
      expect(line.exciseAmount).toBe(200);
      expect(line.exciseInTaxBase).toBe(100);
      expect(line.taxAmount).toBe(198);
      expect(doc.total).toBe(1000 + 200 + 198);
    });

    it('applies a percentage excise to the base net of the document discount', () => {
      const doc = computeDocument({
        countryCode: 'DO',
        currencyCode: 'DOP',
        documentDiscountRate: 0.1,
        lines: [{ ...taxedGood, exciseComponents: [outside] }],
      });
      expect(doc.lines[0].exciseAmount).toBe(90);
      expect(doc.lines[0].taxAmount).toBe(162);
    });

    it('refuses market excises beside a rate or fixed amount of the tenant', () => {
      expect(() =>
        computeDocument({
          countryCode: 'DO',
          currencyCode: 'DOP',
          lines: [{ ...taxedGood, exciseRate: 0.1, exciseComponents: [insc] }],
        }),
      ).toThrow(BadRequestException);
    });

    it('records no excise by code for the tenant\'s own excise', () => {
      const doc = computeDocument({ countryCode: 'DO', currencyCode: 'DOP', lines: [{ ...taxedGood, exciseRate: 0.1 }] });
      expect(doc.lines[0].excises).toEqual([]);
      expect(doc.lines[0].exciseInTaxBase).toBe(100);
    });
  });
});
