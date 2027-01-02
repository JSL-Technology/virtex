import { drawNfeNumericCode, nfeNumericCodeProblem } from './nfe-numeric-code';

/**
 * The `cNF` of an NF-e, by rule B03-10 of the MOC 7.0, Anexo I (rejeição 897): drawn for each
 * document, never a digit repeated, never one of the ten runs the rule lists, never the number.
 */
describe('the NF-e’s numeric code (B03-10)', () => {
  it('refuses every value the rule lists, by name', () => {
    // As the rule writes them (MOC 7.0, Anexo I, B03-10).
    const runs = [
      '12345678',
      '23456789',
      '34567890',
      '45678901',
      '56789012',
      '67890123',
      '78901234',
      '89012345',
      '90123456',
      '01234567',
    ];
    for (const code of runs)
      expect(nfeNumericCodeProblem(code, 1)).toBe('consecutive-digits');
    for (let digit = 0; digit <= 9; digit++)
      expect(nfeNumericCodeProblem(String(digit).repeat(8), 1)).toBe(
        'repeated-digit',
      );
  });

  it('refuses the document’s own number, and accepts it as the code of any other', () => {
    expect(nfeNumericCodeProblem('00000123', 123)).toBe('document-number');
    expect(nfeNumericCodeProblem('00000123', 124)).toBeNull();
  });

  it('refuses what is not eight digits', () => {
    for (const code of ['1234567', '123456789', '1234567a', ''])
      expect(nfeNumericCodeProblem(code, 1)).toBe('format');
  });

  it('draws again when the draw is a value the rule refuses', () => {
    const draws = [12_345_678, 0, 123, 40_716_359];
    const code = drawNfeNumericCode(123, () => draws.shift()!);
    expect(code).toBe('40716359');
    expect(draws).toEqual([]);
  });

  it('pads a small draw to eight digits', () => {
    expect(drawNfeNumericCode(1, () => 4_071)).toBe('00004071');
  });

  it('reports a generator that is not random, rather than drawing forever', () => {
    expect(() => drawNfeNumericCode(1, () => 11_111_111)).toThrow(
      expect.objectContaining({
        messageKey: 'einvoicing.br.numeric_code_not_drawn',
      }),
    );
  });

  it('draws from the cryptographic generator: every code valid, and all but a handful of a thousand distinct', () => {
    const codes = Array.from({ length: 1_000 }, () => drawNfeNumericCode(7));
    for (const code of codes) expect(nfeNumericCodeProblem(code, 7)).toBeNull();
    // A thousand draws of 10⁸ repeat one code about once in two hundred runs: that is chance. Five
    // repeats would be a generator that is not uniform, and chance gives them less than once in 10¹³.
    expect(new Set(codes).size).toBeGreaterThanOrEqual(995);
  });
});
