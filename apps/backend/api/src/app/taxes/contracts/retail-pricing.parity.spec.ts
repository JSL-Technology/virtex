import { priceRetailLines } from '@virtex/shared/types';
import { TaxTreatment } from '../../contracts/tax-calculation/tax-calculation.contract';
import { computeDocument } from './tax-engine';

/**
 * The till prices a ticket with `priceRetailLines`; the server re-prices the sale through the tax
 * engine and refuses it if the figures differ (`pos.totals_changed`). The two must agree on every
 * ticket, in every currency, or a cashier is shown a total the server will not accept (ARQ-05).
 *
 * Deterministic pseudo-random tickets, so a failure names a ticket that can be replayed.
 */
describe('retail pricing ↔ tax engine parity', () => {
  function* tickets(seed: number, count: number) {
    let state = seed;
    const next = () => ((state = (state * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    const rates = [0, 0.16, 0.18, 0.19, 0.12, 0.21];
    for (let i = 0; i < count; i += 1) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 6) }, () => ({
        unitPrice: Math.round(next() * 1_000_000) / 100,
        quantity: 1 + Math.floor(next() * 12),
        taxRate: rates[Math.floor(next() * rates.length)],
      }));
      yield lines;
    }
  }

  for (const currency of ['DOP', 'USD', 'CLP', 'JPY', 'PYG']) {
    it(`agrees with the engine on 500 tickets in ${currency}`, () => {
      for (const lines of tickets(currency.charCodeAt(0) * 7919, 500)) {
        const retail = priceRetailLines(lines, currency);
        const engine = computeDocument({
          countryCode: null,
          currencyCode: currency,
          tenantTaxRates: [0, 0.16, 0.18, 0.19, 0.12, 0.21],
          statutoryTaxRates: null,
          taxDate: '2026-06-01',
          lines: lines.map((line) => ({
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            taxRate: line.taxRate,
            taxTreatment: line.taxRate > 0 ? TaxTreatment.TAXED : TaxTreatment.EXEMPT,
            isService: false,
          })),
        });
        expect({ lines, subtotal: retail.subtotal, tax: retail.tax, total: retail.total }).toEqual({
          lines,
          subtotal: engine.subtotal,
          tax: engine.tax,
          total: engine.total,
        });
        expect(retail.lines.map((line) => [line.subtotal, line.tax])).toEqual(
          engine.lines.map((line) => [line.subtotal, line.taxAmount]),
        );
      }
    });
  }

  it('rounds a tie half away from zero, as the engine does: 13.25 at 18 % is 2.39 of tax', () => {
    // 13.25 × 0.18 = 2.385. The till's old arithmetic, `Math.round((x + ε) × 100) / 100`, gave 2.38
    // — a cent short of what the server charges, so the sale was refused with pos.totals_changed.
    expect(priceRetailLines([{ unitPrice: 13.25, quantity: 1, taxRate: 0.18 }], 'DOP')).toMatchObject({ subtotal: 13.25, tax: 2.39, total: 15.64 });
  });

  it('rounds a currency without minor units to whole units, as the engine does', () => {
    expect(priceRetailLines([{ unitPrice: 1003, quantity: 1, taxRate: 0.18 }], 'CLP')).toMatchObject({ subtotal: 1003, tax: 181, total: 1184 });
  });
});
