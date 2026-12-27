import { ECF_PAYMENT_FORMS } from '@virtex/shared/ecf';
import { loadDgiiSchema, ECF_TYPES, ecfSchemaName } from './dgii-xsd';
import { DGII_TERRITORIAL_CODES } from './dgii-territorial-codes';
import { municipalityCode, provinceCode, unitOfMeasureCode } from './dgii-catalogues';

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

  it.each([
    ['32', '320000'],
    ['320000', '320000'],
    ['Santo Domingo', '320000'],
    ['distrito nacional', '010000'],
    ['santiago', '250000'],
    ['99', null],
    ['', null],
  ])('resolves the province %p to %p', (stored, code) => {
    expect(provinceCode(stored)).toBe(code);
  });

  it.each([
    ['32', 'Santo Domingo Este', '320100'],
    ['32', 'Los Alcarrizos', '320600'],
    ['25', 'Villa González', '250700'],
    ['01', 'Santo Domingo de Guzmán', '010100'],
    ['32', '3201', '320100'],
    ['32', '01', '320100'],
    ['32', '320100', '320100'],
    // Unknown, or from another province: omitted, never guessed.
    ['32', 'Ciudad Inventada', null],
    ['32', '250100', null],
    [null, 'Santo Domingo Este', null],
  ])('resolves the municipality %p / %p to %p', (province, city, code) => {
    expect(municipalityCode(province, city)).toBe(code);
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
    for (const code of Object.values(ECF_PAYMENT_FORMS)) expect(allowed.has(String(Number(code)))).toBe(true);
  });
});
