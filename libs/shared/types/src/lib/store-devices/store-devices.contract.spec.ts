import { convertMass, isMassUnit } from './mass-units.contract';
import {
  composeScaleLabel,
  DEFAULT_SCALE_LABEL_LAYOUT,
  gtinCheckDigit,
  hasValidGtinCheckDigit,
  priceCheckDigit,
  readScaleLabel,
  scaleLabelLayoutProblem,
  type ScaleLabelLayout,
} from './scale-label.contract';
import { gs1Date, gtinCandidates, looksLikeGs1, readGs1ElementString } from './gs1-element-string.contract';
import { readScaleReply } from './scale-reading.contract';

describe('mass units (V6)', () => {
  it('converts by the legal definitions, to six decimals', () => {
    expect(convertMass(1, 'LB', 'KG')).toBe(0.453592);
    expect(convertMass(1.5, 'KG', 'G')).toBe(1500);
    expect(convertMass(1, 'QQ', 'LB')).toBe(100);
    expect(convertMass(2, 'KG', 'UND')).toBeNull();
    expect(isMassUnit('kg')).toBe(true);
    expect(isMassUnit('L')).toBe(false);
  });
});

describe('scale labels (V6)', () => {
  const layout: ScaleLabelLayout = { ...DEFAULT_SCALE_LABEL_LAYOUT };

  it('computes the EAN-13 check digit as GS1 defines it', () => {
    // 4006381333931 is GS1's own worked example.
    expect(gtinCheckDigit('400638133393')).toBe(1);
    expect(hasValidGtinCheckDigit('4006381333931')).toBe(true);
    expect(hasValidGtinCheckDigit('4006381333932')).toBe(false);
  });

  it('reads the PLU and the weight of a label of the default layout', () => {
    const label = composeScaleLabel(layout, '123', 1.234)!;
    expect(label).toMatch(/^2000123012347$|^20001230123\d\d$/);
    expect(readScaleLabel(label, layout)).toEqual({ reading: { plu: '00123', value: 'WEIGHT', weight: 1.234, weightUnit: 'KG' } });
  });

  it('reads a price label, and checks the price check digit when the layout carries one', () => {
    const priced: ScaleLabelLayout = { ...layout, value: 'PRICE', decimals: 2, pluDigits: 4, valueCheckDigit: true };
    expect(scaleLabelLayoutProblem(priced)).toBeNull();
    const label = composeScaleLabel(priced, '42', 87.5)!;
    expect(readScaleLabel(label, priced)).toEqual({ reading: { plu: '0042', value: 'PRICE', amount: 87.5 } });
    // The same label with a wrong price, re-checksummed as EAN-13 so only the price check catches it.
    const tampered = label.slice(0, 7) + '9' + label.slice(8, 12);
    const forged = tampered + gtinCheckDigit(tampered);
    expect(readScaleLabel(forged, priced)).toEqual({ refused: 'price_check_digit' });
  });

  it('computes the GS1 price check digits of 4 and 5 digits', () => {
    // GS1 General Specifications, worked examples of §7.9.6.
    expect(priceCheckDigit('2875')).toBe(9);
    expect(priceCheckDigit('14685')).toBe(6);
  });

  it('refuses a misread label and ignores an ordinary barcode', () => {
    const label = composeScaleLabel(layout, '7', 0.5)!;
    const misread = label.slice(0, 12) + ((Number(label[12]) + 1) % 10);
    expect(readScaleLabel(misread, layout)).toEqual({ refused: 'check_digit' });
    expect(readScaleLabel('7501031311309', layout)).toEqual({ refused: 'not_a_scale_label' });
    expect(readScaleLabel('ABC', layout)).toEqual({ refused: 'not_a_scale_label' });
  });

  it('says what is wrong with a layout no scale could print', () => {
    expect(scaleLabelLayoutProblem({ ...layout, prefixes: ['19'] })).toBe('invalid_prefix');
    expect(scaleLabelLayoutProblem({ ...layout, pluDigits: 7 })).toBe('invalid_plu_digits');
    expect(scaleLabelLayoutProblem({ ...layout, decimals: 4 })).toBe('invalid_decimals');
    expect(scaleLabelLayoutProblem({ ...layout, weightUnit: 'UND' })).toBe('invalid_weight_unit');
    expect(scaleLabelLayoutProblem({ ...layout, pluDigits: 6, decimals: 2, valueCheckDigit: true })).toBe('value_check_digit_needs_4_or_5_digits');
  });
});

describe('GS1 element strings (V6)', () => {
  const today = new Date('2026-12-20T12:00:00Z');

  it('reads a DataMatrix with GTIN, expiry, lot and serial, separated by GS', () => {
    const code = ']d20107501031311309' + '17280630' + '10LOT-A1\u001d' + '21SN0001';
    expect(looksLikeGs1(code)).toBe(true);
    expect(readGs1ElementString(code, today)).toEqual({
      gtin: '07501031311309',
      expiry: '2028-06-30',
      lot: 'LOT-A1',
      serial: 'SN0001',
    });
  });

  it('reads the human-readable form a person types', () => {
    expect(readGs1ElementString('(01)07501031311309(10)L7(17)270100', today)).toEqual({
      gtin: '07501031311309',
      lot: 'L7',
      expiry: '2027-01-31',
    });
  });

  it('reads a net weight and refuses an unknown identifier or an impossible date', () => {
    expect(readGs1ElementString('01075010313113093103001250', today)).toEqual({ gtin: '07501031311309', netWeightKg: 1.25 });
    expect(readGs1ElementString('0107501031311309' + '99ABC', today)).toBeNull();
    expect(readGs1ElementString('0107501031311309' + '17271340', today)).toBeNull();
  });

  it('places two-digit years in GS1\'s sliding century', () => {
    expect(gs1Date('990101', today)).toBe('1999-01-01');
    expect(gs1Date('760101', today)).toBe('2076-01-01');
  });

  it('matches a GTIN-14 to the GTIN-13 printed under the bars', () => {
    expect(gtinCandidates('07501031311309')).toEqual(['07501031311309', '7501031311309']);
    expect(looksLikeGs1('7501031311309')).toBe(false);
  });
});

describe('scale replies (V6)', () => {
  it('reads the header-comma family', () => {
    expect(readScaleReply('ST,GS,+001.234kg\r\n')).toEqual({ status: 'stable', weight: 1.234, unit: 'KG' });
    expect(readScaleReply('US,GS,+001.230kg\r\n')).toEqual({ status: 'unstable' });
    expect(readScaleReply('OL,GS,+999.999kg\r\n')).toEqual({ status: 'overload' });
    expect(readScaleReply('ST,NT,+000.000kg\r\n')).toEqual({ status: 'zero' });
  });

  it('reads framed weights, in the scale\'s unit when it sends none', () => {
    expect(readScaleReply('\u000201.234\r')).toEqual({ status: 'stable', weight: 1.234, unit: 'KG' });
    expect(readScaleReply('\u000202.500 LB\u0003', 'KG')).toEqual({ status: 'stable', weight: 2.5, unit: 'LB' });
    expect(readScaleReply('\u000201.234?\r')).toEqual({ status: 'unstable' });
    expect(readScaleReply('-00.120\r')).toEqual({ status: 'underload' });
    expect(readScaleReply('\u0002\r')).toEqual({ status: 'unreadable' });
    expect(readScaleReply('hello')).toEqual({ status: 'unreadable' });
  });
});
