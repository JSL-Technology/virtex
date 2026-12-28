import { BadRequestException } from '@nestjs/common';
import { allowedTaxFractions, assertAllowedTaxRate, type DocumentTaxRates } from './document-tax-rates.contract';

/**
 * Which rates a document may carry: those of the country on its date and the company's own. One rule
 * for sales, purchases, products and the till.
 */
describe('the tax rates a document may carry', () => {
  const dominican = (tenantTaxRates?: number[]): DocumentTaxRates => ({
    countryCode: 'DO',
    statutoryTaxRates: [0.18, 0.16, 0],
    tenantTaxRates,
    taxDate: '2026-08-31',
  });
  const american = (tenantTaxRates?: number[]): DocumentTaxRates => ({ countryCode: 'US', statutoryTaxRates: null, tenantTaxRates });

  it('accepts every rate in force, the reduced one and zero included', () => {
    for (const rate of [0.18, 0.16, 0]) expect(() => assertAllowedTaxRate(rate, dominican())).not.toThrow();
  });

  it('refuses one nobody levies, naming those there are', () => {
    expect(() => assertAllowedTaxRate(0.21, dominican())).toThrow(BadRequestException);
    expect(() => assertAllowedTaxRate(0.21, dominican())).toThrow(
      expect.objectContaining({
        messageKey: 'invoices.tax_rate_rate_not_valid_country',
        params: { rate: '21%', countryCode: 'DO', allowed: '18%, 16%, 0%' },
      }),
    );
  });

  it("accepts the company's own beside them, and nothing else for it", () => {
    expect(() => assertAllowedTaxRate(0.12, dominican([0.12]))).not.toThrow();
    expect(() => assertAllowedTaxRate(0.18, dominican([0.12]))).not.toThrow();
    expect(() => assertAllowedTaxRate(0.21, dominican([0.12]))).toThrow();
  });

  it('constrains a market with no national rate only once the company states its own', () => {
    expect(() => assertAllowedTaxRate(0.0825, american())).not.toThrow();
    expect(() => assertAllowedTaxRate(0.0825, american([0.0825, 0.06]))).not.toThrow();
    expect(() => assertAllowedTaxRate(0.5, american([0.0825, 0.06]))).toThrow();
  });

  it('offers each rate once, whichever list it comes from', () => {
    expect(allowedTaxFractions(dominican([0.18, 0.28]))).toEqual([0.28, 0.18, 0.16, 0]);
  });

  it('names the date when nothing was in force on it', () => {
    expect(() => assertAllowedTaxRate(0.18, { countryCode: 'DO', statutoryTaxRates: [], taxDate: '2012-12-31' })).toThrow(
      expect.objectContaining({ messageKey: 'invoices.no_tax_rate_in_force_on_date', params: { countryCode: 'DO', date: '2012-12-31' } }),
    );
  });
});
