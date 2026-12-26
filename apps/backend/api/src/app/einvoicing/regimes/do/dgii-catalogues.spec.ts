import { DGII_TERRITORIAL_CODES } from '@virtex/shared/ecf';
import { loadDgiiSchema, ECF_TYPES, ecfSchemaName } from './dgii-xsd';
import { DGII_PAYMENT_FORMS, DGII_TERRITORIAL_CODE_SET, provinceCode, unitOfMeasureCode } from './dgii-catalogues';
import { fiscalFieldsFor, validateFiscalFields } from '../../../markets';

/**
 * The coded catalogues against the DGII's own enumerations. The previous ones were transcribed by
 * hand and were wrong in ways no test noticed: two-digit provinces where the schema has six digits,
 * kilograms sent as «Barril», a swap sent as «Bonos» (audit 2026-12-10, C-02).
 */
describe('DGII catalogues', () => {
  const enumeration = (typeName: string, schema = loadDgiiSchema('e-CF 31 v.1.0.xsd')): string[] => {
    const start = schema.indexOf(`name="${typeName}"`);
    const end = schema.indexOf('</xs:simpleType>', start);
    return [...schema.slice(start, end).matchAll(/enumeration value=\s*"([^"]+)"/g)].map((m) => m[1]);
  };

  it('holds exactly the territorial codes every e-CF schema enumerates', () => {
    const ours = DGII_TERRITORIAL_CODES.map(([code]) => code);
    for (const tipo of ECF_TYPES) {
      expect(enumeration('ProvinciaMunicipioType', loadDgiiSchema(ecfSchemaName(tipo)))).toEqual(ours);
    }
  });

  /**
   * The province in the one form every door stores (L-7): the two-digit division. A name, or the
   * schema's own six-digit form, used to be translated on every read; nothing stores them now.
   */
  it.each([
    ['32', '320000'],
    ['01', '010000'],
    ['320000', null],
    ['Santo Domingo', null],
    ['99', null],
    ['', null],
    [null, null],
  ])('reads the province %p as %p', (stored, code) => {
    expect(provinceCode(stored)).toBe(code);
  });

  describe('the municipality a Dominican company declares (L-7)', () => {
    const municipio = fiscalFieldsFor('DO').find((field) => field.key === 'municipio');
    const offered = municipio?.options ?? [];

    it('is a code of the schema, a municipality or a distrito municipal, never a province', () => {
      expect(municipio).toMatchObject({ type: 'select', required: false });
      expect(offered.length).toBeGreaterThan(350);
      for (const option of offered) {
        expect(DGII_TERRITORIAL_CODE_SET.has(option.code)).toBe(true);
        expect(option.code.endsWith('0000')).toBe(false);
        expect(option.division).toBe(option.code.slice(0, 2));
      }
    });

    it('offers each place once: a seat is left out where its municipality, or a lower code, names it', () => {
      const codes = offered.map((option) => option.code);
      expect(new Set(codes).size).toBe(codes.length);
      // The seat of Santo Domingo Este, and the longer-named seat of Pepillo Salcedo.
      expect(codes).toEqual(expect.arrayContaining(['320100', '150500']));
      expect(codes).not.toContain('320101');
      expect(codes).not.toContain('150501');
      // Neiba is 030001, with no 030100: the municipality stays, and 030101 that repeats it goes.
      expect(codes).toContain('030001');
      expect(codes).not.toContain('030101');
      // A name alone identifies nothing: a distrito municipal of Baní, and the municipality Matanzas.
      expect(offered.find((option) => option.code === '170102')?.label).toBe('Matanzas (Baní)');
      expect(offered.find((option) => option.code === '170300')?.label).toBe('Matanzas');
      for (const division of new Set(offered.map((option) => option.division))) {
        const labels = offered.filter((option) => option.division === division).map((option) => option.label);
        expect(new Set(labels).size).toBe(labels.length);
      }
    });

    it('is accepted within the company\'s province only, and never without one', () => {
      // `tipoIngreso` is required of every Dominican company; answered, so only the municipality is judged.
      const answers = (municipio: string) => ({ tipoIngreso: '01', municipio });
      expect(validateFiscalFields('DO', undefined, answers('320100'), { division: '32' })).toEqual([]);
      expect(validateFiscalFields('DO', undefined, answers('320100'), { division: '25' })).toEqual([
        expect.objectContaining({ key: 'municipio', reason: 'unknown_option' }),
      ]);
      expect(validateFiscalFields('DO', undefined, answers('320100'))).toEqual([
        expect.objectContaining({ key: 'municipio', reason: 'unknown_option' }),
      ]);
      // A place name in its stead, as the city used to be read.
      expect(validateFiscalFields('DO', undefined, answers('Santo Domingo Este'), { division: '32' })).toEqual([
        expect.objectContaining({ key: 'municipio', reason: 'unknown_option' }),
      ]);
    });
  });

  it('sends only unit codes the schema enumerates, with the meaning it gives them', () => {
    const allowed = new Set(enumeration('UnidadMedidaType'));
    for (const unit of ['UND', 'KG', 'LB', 'LITRO', 'GAL', 'HORA', 'CAJA', 'M2', 'DOCENA', 'PAQUETE']) {
      expect(allowed.has(unitOfMeasureCode(unit) ?? '')).toBe(true);
    }
    expect(unitOfMeasureCode('KG')).toBe('21'); // Kilogramo, not 1 (Barril)
    expect(unitOfMeasureCode('Día')).toBe('12');
    expect(unitOfMeasureCode('furlong')).toBeNull();
  });

  it('sends only payment-form codes the schema enumerates', () => {
    const allowed = new Set(enumeration('FormaPagoType'));
    for (const code of Object.values(DGII_PAYMENT_FORMS)) expect(allowed.has(String(Number(code)))).toBe(true);
  });
});
