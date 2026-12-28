import { BillFormValue, estimatedTotals, quoteRequestOf, statedFigures, taxGap, taxIsTyped, uniformRateOf } from './bill-figures';

const bill = (over: Partial<BillFormValue> = {}): BillFormValue => ({
  vendorId: 's1',
  issuer: 'SUPPLIER',
  selfIssuedDocumentType: '',
  supplierFiscalNumber: '',
  date: '2026-12-01',
  currencyCode: 'DOP',
  taxStated: false,
  taxAmount: null,
  taxOverrideReason: '',
  taxToCost: 0,
  taxProportional: 0,
  withholdingStated: false,
  taxWithheld: null,
  incomeTaxWithheld: null,
  withholdingOverrideReason: '',
  exciseAmount: 0,
  otherTaxes: 0,
  serviceCharge: 0,
  lines: [{ quantity: 1, unitPrice: 1_000, productId: '', nature: 'SERVICES', taxRate: 0.18 }],
  ...over,
});

describe('the figures a supplier bill states', () => {
  it('states no tax and no withholding while nobody took them over: zero is not «nothing to say»', () => {
    const stated = statedFigures(bill({ taxWithheld: 0, incomeTaxWithheld: 0 }), true);
    expect(stated).toEqual({ exciseAmount: 0, otherTaxes: 0, serviceCharge: 0, taxToCost: 0, taxProportional: 0 });
  });

  it('states a zero somebody chose, with its reason', () => {
    const stated = statedFigures(bill({ withholdingStated: true, taxWithheld: 0, incomeTaxWithheld: null, withholdingOverrideReason: ' Exento ' }), true);
    expect(stated).toMatchObject({ taxWithheld: 0, incomeTaxWithheld: 0, withholdingOverrideReason: 'Exento' });
  });

  it('asks with the tax carried to cost, whoever issues the document, so the answer can refuse it', () => {
    const cost = { taxToCost: 120, taxProportional: 30 };
    expect(quoteRequestOf(bill(cost), undefined, true)).toMatchObject(cost);
    expect(statedFigures(bill({ ...cost, issuer: 'COMPANY', exciseAmount: 9 }), true)).toEqual({ ...cost, exciseAmount: 0, otherTaxes: 0, serviceCharge: 0 });
  });

  it('states no withholding in a market that has none', () => {
    expect(statedFigures(bill({ withholdingStated: true, taxWithheld: 10 }), false)).not.toHaveProperty('taxWithheld');
  });

  it('types the tax as one figure only while no line says its rate, or when it is corrected', () => {
    const unrated = [{ ...bill().lines[0], taxRate: null }];
    expect(taxIsTyped(bill())).toBe(false);
    expect(taxIsTyped(bill({ taxStated: true }))).toBe(true);
    expect(taxIsTyped(bill({ lines: unrated }))).toBe(true);
    // A document of the company's own declares line by line, whatever was typed before.
    expect(taxIsTyped(bill({ issuer: 'COMPANY', taxStated: true, lines: unrated }))).toBe(false);
  });

  it('asks nothing without a date, and counts a half-typed line as zero', () => {
    expect(quoteRequestOf(bill({ date: '' }), undefined, true)).toBeNull();
    const request = quoteRequestOf(bill({ lines: [{ ...bill().lines[0], quantity: null, unitPrice: -5 }] }), undefined, true);
    expect(request?.lines).toEqual([{ quantity: 0, unitPrice: 0, productId: undefined, nature: 'SERVICES', taxRate: 0.18 }]);
  });

  it('estimates line by line, as the server rounds, until it answers', () => {
    const lines = [0.05, 0.05].map((unitPrice) => ({ ...bill().lines[0], unitPrice }));
    const value = bill({ lines });
    // 18 % of 0.05 is 0.009: a cent on each line, not on their sum.
    expect(estimatedTotals(value, statedFigures(value, true), { taxWithheld: 0.02, incomeTaxWithheld: 0 })).toEqual({
      subtotal: 0.1,
      taxAmount: 0.02,
      withheld: 0.02,
      total: 0.12,
      payable: 0.1,
    });
  });

  it('finds the one rate that explains a document\'s tax, and none for a mix', () => {
    const rates = [0.18, 0.16, 0];
    const lines = [{ quantity: 1, unitPrice: 1_000 }, { quantity: 2, unitPrice: 250 }];
    expect(uniformRateOf(lines, 270, rates, 'DOP')).toBe(0.18);
    expect(uniformRateOf(lines, 0, rates, 'DOP')).toBe(0);
    expect(uniformRateOf(lines, 180, rates, 'DOP')).toBeNull();
    expect(uniformRateOf([], 180, rates, 'DOP')).toBeNull();
    // 19 % of 990 is 188.1: the supplier printed 188, because its currency has no cents.
    expect(uniformRateOf([{ quantity: 1, unitPrice: 990 }], 188, [0.19, 0], 'CLP')).toBe(0.19);
  });

  it('tells a tax rounded line by line from another tax', () => {
    const lines = [0.05, 0.05].map((unitPrice) => ({ quantity: 1, unitPrice, taxRate: 0.18 }));
    expect(taxGap(lines, 0.02, 'DOP')).toEqual({ exact: true, withinRounding: true });
    // The supplier rounded the sum, 0.018, and not each line.
    expect(taxGap([...lines, ...lines], 0.04, 'DOP')).toEqual({ exact: true, withinRounding: true });
    expect(taxGap([...lines, ...lines], 0.03, 'DOP')).toEqual({ exact: false, withinRounding: true });
    expect(taxGap(lines, 1, 'DOP')).toEqual({ exact: false, withinRounding: false });
  });
});
