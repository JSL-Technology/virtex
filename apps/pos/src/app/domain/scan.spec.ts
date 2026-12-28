import { DEFAULT_SCALE_LABEL_LAYOUT, composeScaleLabel, type ScaleLabelLayout } from '@virtex/shared/types';
import type { CatalogueItem } from '../core/pos-api.service';
import { bareScalePlu, resolveScan } from './scan';

const item = (over: Partial<CatalogueItem> = {}): CatalogueItem => ({
  id: 'p1',
  name: 'QA-Queso de freír',
  sku: 'QA-QSO',
  barcode: null,
  price: 400,
  taxRate: 0,
  kind: 'GOOD',
  stock: 50,
  unitOfMeasure: 'KG',
  imageUrl: null,
  categoryId: null,
  categoryName: null,
  scalePlu: '123',
  weighed: true,
  ...over,
});

const weight: ScaleLabelLayout & { prefix: string } = { ...DEFAULT_SCALE_LABEL_LAYOUT, prefixes: ['20'], prefix: '20' };
const price: ScaleLabelLayout & { prefix: string } = {
  prefix: '22',
  prefixes: ['22'],
  pluDigits: 5,
  value: 'PRICE',
  decimals: 2,
  weightUnit: '',
  valueCheckDigit: false,
};
const today = new Date(2026, 11, 20, 15, 0, 0);

/** GS1 element string with the FNC1 group separator after a variable-length field. */
const GS = '\u001d';

/** Doc 15, V6: what a scan names, read the way the shop's devices write it. */
describe('resolveScan', () => {
  const cheese = item();
  const ham = item({ id: 'p2', name: 'QA-Jamón', scalePlu: '7', unitOfMeasure: 'LB' });
  const pills = item({ id: 'p3', name: 'QA-Tabletas', scalePlu: null, weighed: false, unitOfMeasure: 'UND', barcode: '7460000000017', trackingMethod: 'SERIAL_NUMBER' });
  const catalogue = [cheese, ham, pills];

  it('reads a weight label: the item by its PLU, the weight in the item\'s own unit', () => {
    const code = composeScaleLabel(weight, '00123', 1.235)!;
    expect(resolveScan(code, catalogue, [weight], today)).toEqual({ kind: 'item', item: cheese, quantity: 1.235 });
    // The same label for an item stocked in pounds is converted.
    const hamCode = composeScaleLabel(weight, '7', 0.5)!;
    expect(resolveScan(hamCode, catalogue, [weight], today)).toEqual({ kind: 'item', item: ham, quantity: 1.102311 });
  });

  it('reads a price label: the quantity is the price over the unit price', () => {
    const code = composeScaleLabel(price, '123', 600)!;
    expect(resolveScan(code, catalogue, [price], today)).toEqual({ kind: 'item', item: cheese, quantity: 1.5 });
  });

  it('refuses a misread label, an unknown PLU, and a weight label on an item not sold by weight', () => {
    const good = composeScaleLabel(weight, '123', 1)!;
    const misread = good.slice(0, 12) + String((Number(good[12]) + 1) % 10);
    expect(resolveScan(misread, catalogue, [weight], today)).toEqual({ kind: 'refused', reason: 'scale_label_unreadable', params: { code: misread } });
    expect(resolveScan(composeScaleLabel(weight, '999', 1)!, catalogue, [weight], today)).toEqual({ kind: 'refused', reason: 'scale_plu_unknown', params: { plu: '999' } });
    const each = item({ id: 'p4', name: 'QA-Pan', scalePlu: '55', unitOfMeasure: 'UND', weighed: false });
    expect(resolveScan(composeScaleLabel(weight, '55', 1)!, [each], [weight], today)).toEqual({ kind: 'refused', reason: 'scale_label_not_weighed', params: { name: 'QA-Pan' } });
    const free = item({ price: 0, cataloguePrice: 0 });
    expect(resolveScan(composeScaleLabel(price, '123', 10)!, [free], [price], today)).toEqual({ kind: 'refused', reason: 'scale_label_no_price', params: { name: free.name } });
  });

  it('lets a product\'s own barcode win over a scale layout, and ignores labels of prefixes not configured', () => {
    const code = composeScaleLabel(weight, '123', 1)!;
    const registered = item({ id: 'p9', scalePlu: null, barcode: code, unitOfMeasure: 'UND', weighed: false });
    expect(resolveScan(code, [registered, cheese], [weight], today)).toEqual({ kind: 'item', item: registered });
    expect(resolveScan(code, catalogue, [], today)).toEqual({ kind: 'unknown' });
  });

  it('reads a GS1 DataMatrix: the item by its GTIN, with its serial and lot', () => {
    const code = `]d201074600000000171726123110QA-L1${GS}21QA-S-0001`;
    expect(resolveScan(code, catalogue, [], today)).toEqual({ kind: 'item', item: pills, serial: 'QA-S-0001', lot: 'QA-L1' });
    const parenthesised = '(01)07460000000017(17)261231(21)QA-S-0002';
    expect(resolveScan(parenthesised, catalogue, [], today)).toEqual({ kind: 'item', item: pills, serial: 'QA-S-0002' });
  });

  it('refuses an expired pack at the counter, and sells one that expires today', () => {
    const expired = '(01)07460000000017(17)261219(21)QA-S-0003';
    expect(resolveScan(expired, catalogue, [], today)).toEqual({
      kind: 'refused',
      reason: 'gs1_expired',
      params: { name: pills.name, expiry: '2026-12-19' },
    });
    expect(resolveScan('(01)07460000000017(17)261220', catalogue, [], today)).toEqual({ kind: 'item', item: pills });
    expect(resolveScan('(01)07469999999990(17)271231', catalogue, [], today)).toEqual({
      kind: 'refused',
      reason: 'gs1_unknown_gtin',
      params: { gtin: '07469999999990' },
    });
  });

  it('keeps PLUs without leading zeros, as the product keeps them', () => {
    expect(bareScalePlu('00123')).toBe('123');
    expect(bareScalePlu('0000')).toBe('0');
    expect(resolveScan('   ', catalogue, [weight], today)).toEqual({ kind: 'unknown' });
  });
});
