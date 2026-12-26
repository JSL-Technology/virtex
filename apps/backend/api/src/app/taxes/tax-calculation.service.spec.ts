import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { TaxCalculationService } from './tax-calculation.service';

/**
 * Purchases are priced by the same engine as sales (ARQ-05): every rate checked against what is in
 * force on the document's date, the tax a line names fixing its rate, each line rounded to the
 * currency's minor units and the totals summed from the rounded parts.
 */
describeWithDb('TaxCalculationService — purchases', () => {
  let db: AppRoleHarness;
  let org: string;
  let standard: string;
  let expired: string;
  let fixed: string;
  const engine = new TaxCalculationService();

  const tax = async (name: string, rate: number, type: 'Porcentaje' | 'Fijo', from: string | null, to: string | null) =>
    (
      await db.admin.query<{ id: string }[]>(
        `INSERT INTO taxes (name, rate, type, organization_id, effective_from, effective_to)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [name, rate, type, org, from, to],
      )
    )[0].id;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    org = await createTestOrganization(db.admin, 'Tax engine purchases');
    await db.admin.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [org]);
    standard = await tax('ITBIS 18', 18, 'Porcentaje', '2020-01-01', null);
    expired = await tax('ITBIS 16 (old)', 16, 'Porcentaje', '2015-01-01', '2019-12-31');
    fixed = await tax('Fixed levy', 5, 'Fijo', null, null);
  });
  afterAll(async () => dropTestOrganization(db.admin, org));

  const price = (date: string, currencyCode: string, lines: Parameters<TaxCalculationService['computePurchase']>[2]['lines']) =>
    engine.computePurchase(db.manager(), org, { date, currencyCode, lines });

  afterAll(() => db?.close());

  it('derives the rate from the tax a line names, and keeps the tax on the line', () =>
    db.asTenant(org, async () => {
      const result = await price('2026-06-01', 'DOP', [{ quantity: 3, unitPrice: 33.33, taxId: standard }]);
      expect(result.lines[0]).toEqual({ amount: 99.99, taxRate: 0.18, taxId: standard, taxAmount: 18 });
      expect(result).toMatchObject({ subtotal: 99.99, taxTotal: 18, total: 117.99 });
    }));

  it('refuses a rate that contradicts the tax the line names', () =>
    db.asTenant(org, async () => {
      await expect(price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxId: standard, taxRate: 0.16 }])).rejects.toMatchObject({
        messageKey: 'taxes.line_rate_differs_from_tax',
        params: { line: 1, rate: '16.00%', expected: '18.00%' },
      });
    }));

  it('refuses a tax not in force on the date, and a fixed amount as a rate', () =>
    db.asTenant(org, async () => {
      await expect(price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxId: expired }])).rejects.toMatchObject({
        messageKey: 'taxes.line_tax_not_applicable',
        params: { line: 1, date: '2026-06-01' },
      });
      await expect(price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxId: fixed }])).rejects.toMatchObject({
        messageKey: 'taxes.line_tax_not_applicable',
      });
      // The same old tax on a date it was in force prices.
      expect((await price('2018-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxId: expired }])).taxTotal).toBe(16);
    }));

  it('refuses a bare rate that is not in force on the date', () =>
    db.asTenant(org, async () => {
      const refusal = price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxRate: 0.07 }]);
      await expect(refusal).rejects.toMatchObject({ messageKey: 'invoices.tax_rate_rate_not_valid_country' });
      // Each rate in force named once, though the national table holds 0 % for exempt and for
      // zero-rated and the engine adds the exemption again.
      const { params } = (await refusal.catch((error: { params: { allowed: string } }) => error)) as { params: { allowed: string } };
      const allowed = params.allowed.split(', ');
      expect(allowed).toEqual([...new Set(allowed)]);
      expect(allowed).toEqual(expect.arrayContaining(['0%', '18%']));
    }));

  it('names the tax a bare rate belongs to when exactly one tax in force carries it', () =>
    db.asTenant(org, async () => {
      const named = await price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxRate: 0.18 }]);
      expect(named.lines[0]).toMatchObject({ taxId: standard, taxRate: 0.18, taxAmount: 18 });
      // A second tax at the same rate: the line stays unnamed, as the migration left such lines.
      const twin = await tax('ITBIS 18 (twin)', 18, 'Porcentaje', '2026-01-01', null);
      try {
        const ambiguous = await price('2026-06-01', 'DOP', [{ quantity: 1, unitPrice: 100, taxRate: 0.18 }]);
        expect(ambiguous.lines[0]).toMatchObject({ taxId: null, taxRate: 0.18, taxAmount: 18 });
      } finally {
        await db.admin.query(`DELETE FROM taxes WHERE id = $1`, [twin]);
      }
    }));

  it('accepts a line without tax, and prices it exempt', () =>
    db.asTenant(org, async () => {
      const result = await price('2026-06-01', 'DOP', [{ quantity: 2, unitPrice: 10 }, { quantity: 1, unitPrice: 50, taxRate: 0 }]);
      expect(result).toMatchObject({ subtotal: 70, taxTotal: 0, total: 70 });
      expect(result.lines.map((line) => line.taxId)).toEqual([null, null]);
    }));

  it('rounds each line to the currency, and sums the rounded parts', () =>
    db.asTenant(org, async () => {
      // 0.30 at 18 % is 0.054 of tax: 0.05 per line, 0.15 for three. Rounding only the total
      // would give 0.16 — a cent the supplier's bill never shows.
      const dop = await price('2026-06-01', 'DOP', [1, 2, 3].map(() => ({ quantity: 1, unitPrice: 0.3, taxId: standard })));
      expect(dop.lines.map((line) => line.taxAmount)).toEqual([0.05, 0.05, 0.05]);
      expect(dop).toMatchObject({ subtotal: 0.9, taxTotal: 0.15, total: 1.05 });
      // A currency without minor units rounds to whole units.
      const jpy = await price('2026-06-01', 'JPY', [{ quantity: 1, unitPrice: 1003, taxId: standard }]);
      expect(jpy).toMatchObject({ subtotal: 1003, taxTotal: 181, total: 1184 });
    }));

  // A till that rang a sale offline (R-05): the customer paid the rate the till charged and holds its
  // comprobante. The same arithmetic, but the sale is recorded as made instead of refused.
  it('refuses a sale at a rate not in force, unless the sale was already charged', () =>
    db.asTenant(org, async () => {
      const lines = [{ quantity: 2, unitPrice: 10.01, taxRate: 0.07, isService: false }];
      await expect(engine.computeSale(db.manager(), org, { date: '2026-06-01', currencyCode: 'DOP', lines })).rejects.toMatchObject({
        messageKey: 'invoices.tax_rate_rate_not_valid_country',
      });
      const charged = await engine.computeSale(db.manager(), org, { date: '2026-06-01', currencyCode: 'DOP', lines, alreadyCharged: true });
      // 20.02 × 7 % = 1.4014, rounded to the currency as every other sale is.
      expect(charged).toMatchObject({ subtotal: 20.02, tax: 1.4, total: 21.42 });
    }));
});
