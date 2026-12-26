import {
  documentFiscalFieldsFor,
  resolveDocumentFiscalAttributes,
  validateDocumentFiscalAttributes,
  fiscalFieldsFor,
  isSupportedFiscalCountry,
  normalizeFiscalFields,
  taxpayerKindAffectsValidation,
  validateFiscalFields,
} from './queries/identity';
import spanishCatalogue from '../i18n/messages/es.json';
import { allMarkets } from './registry';

const spanish = spanishCatalogue as Record<string, string>;

/**
 * The fiscal data each country actually needs to issue a document.
 *
 * Signup collected name, tax id and a structured address, and stopped there — so a Mexican tenant
 * was onboarded and charged without a `RegimenFiscal`, which means no CFDI 4.0 can be stamped for
 * them; an Argentine one without a `Condición frente al IVA` or a `Punto de Venta`; a Brazilian one
 * without a `CRT` or an `Inscrição Estadual`. Collecting these afterwards means asking a paying
 * customer to redo onboarding before their first invoice.
 */
describe('country fiscal fields', () => {
  describe('the markets that need extra data declare it', () => {
    it.each([
      ['MX', 'regimenFiscal'],
      ['AR', 'condicionIva'],
      ['AR', 'puntoVenta'],
      ['CO', 'responsabilidadesFiscales'],
      ['BR', 'regimeTributario'],
      ['BR', 'inscricaoEstadual'],
      ['CL', 'giro'],
      ['CL', 'codigoActividadEconomica'],
      ['PE', 'ubigeo'],
      ['EC', 'obligadoContabilidad'],
      ['DO', 'tipoIngreso'],
    ])('%s asks for %s', (country, key) => {
      expect(fiscalFieldsFor(country).map((field) => field.key)).toContain(key);
    });
  });

  describe('required answers are actually required', () => {
    it('rejects a Mexican signup with no régimen fiscal', () => {
      const errors = validateFiscalFields('MX', 'company', {});
      expect(errors).toEqual([
        expect.objectContaining({ key: 'regimenFiscal', reason: 'required' }),
      ]);
    });

    it('accepts one that supplies it', () => {
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '601' })).toEqual([]);
    });

    it('rejects a régimen the SAT catalogue does not contain', () => {
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '999' })).toEqual([
        expect.objectContaining({ key: 'regimenFiscal', reason: 'unknown_option' }),
      ]);
    });
  });

  describe('the catalogue narrows by taxpayer kind', () => {
    it('offers a persona moral régimen only to a company', () => {
      // 601 "General de Ley Personas Morales" is not available to a natural person.
      expect(validateFiscalFields('MX', 'individual', { regimenFiscal: '601' })).toEqual([
        expect.objectContaining({ key: 'regimenFiscal', reason: 'unknown_option' }),
      ]);
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '601' })).toEqual([]);
    });

    it('offers a persona física régimen only to a natural person', () => {
      // 612 "Personas Físicas con Actividades Empresariales y Profesionales".
      expect(validateFiscalFields('MX', 'individual', { regimenFiscal: '612' })).toEqual([]);
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '612' })).toEqual([
        expect.objectContaining({ key: 'regimenFiscal', reason: 'unknown_option' }),
      ]);
    });

    it('offers RESICO to both, as the catalogue does', () => {
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '626' })).toEqual([]);
      expect(validateFiscalFields('MX', 'individual', { regimenFiscal: '626' })).toEqual([]);
    });
  });

  describe('text fields are checked against the authority’s shape', () => {
    it('accepts a well-formed Argentine punto de venta', () => {
      expect(
        validateFiscalFields('AR', 'company', { condicionIva: '1', puntoVenta: '0001' }),
      ).toEqual([]);
    });

    it('rejects one that is not numeric', () => {
      expect(
        validateFiscalFields('AR', 'company', { condicionIva: '1', puntoVenta: 'PDV-1' }),
      ).toEqual([expect.objectContaining({ key: 'puntoVenta', reason: 'bad_format' })]);
    });

    it('accepts ISENTO for a Brazilian inscrição estadual', () => {
      expect(
        validateFiscalFields('BR', 'company', {
          regimeTributario: '1',
          inscricaoEstadual: 'ISENTO',
        }),
      ).toEqual([]);
    });

    it('requires a six-digit Peruvian ubigeo', () => {
      expect(validateFiscalFields('PE', 'company', { ubigeo: '150101' })).toEqual([]);
      expect(validateFiscalFields('PE', 'company', { ubigeo: '15' })).toEqual([
        expect.objectContaining({ key: 'ubigeo', reason: 'bad_format' }),
      ]);
    });
  });

  describe('nothing the country did not ask for is accepted or stored', () => {
    it('rejects an unknown key rather than ignoring it', () => {
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '601', sneaky: 'x' })).toEqual([
        expect.objectContaining({ key: 'sneaky', reason: 'unexpected' }),
      ]);
    });

    it('drops unknown keys when normalising for storage', () => {
      expect(
        normalizeFiscalFields('MX', 'company', { regimenFiscal: '601', sneaky: 'x' }),
      ).toEqual({ regimenFiscal: '601' });
    });

    it('trims what it keeps', () => {
      expect(normalizeFiscalFields('MX', 'company', { regimenFiscal: '  601  ' })).toEqual({
        regimenFiscal: '601',
      });
    });

    it('stores nothing for a country that asks for nothing extra', () => {
      expect(normalizeFiscalFields('UY', 'company', { anything: 'x' })).toEqual({});
      expect(validateFiscalFields('UY', 'company', {})).toEqual([]);
    });
  });

  describe('profile completeness', () => {
    it('every profile declares whether the market can issue documents', () => {
      for (const market of allMarkets()) {
        expect(['available', 'preview']).toContain(market.profile.marketStatus);
      }
    });

    it('every profile has tax-id rules, so no country is registrable without validation', () => {
      for (const market of allMarkets()) {
        // The per-country map was retired; a country is validatable when it has a registration
        // document in the catalogue, which is what `isSupportedFiscalCountry` now reads.
        expect(isSupportedFiscalCountry(market.code)).toBe(true);
      }
    });

    it('every select option carries a non-empty code and label', () => {
      for (const market of allMarkets()) {
        for (const field of market.identity.fiscalFields) {
          if (field.type !== 'select') continue;
          expect(field.options?.length).toBeGreaterThan(0);
          for (const option of field.options ?? []) {
            expect(option.code.trim()).not.toEqual('');
            expect(option.label.trim()).not.toEqual('');
          }
        }
      }
    });

    /** Every field any screen asks, of the company, of a purchase or of a product. */
    const askedBy = (market: ReturnType<typeof allMarkets>[number]) =>
      [...market.identity.fiscalFields, ...market.purchases.fiscalAttributes, ...(market.taxes.excise?.productFields ?? [])].map((field) => ({ market: market.code, field }));

    it('shows beside a label only a code the authority publishes, never a name of the product’s (QA-24)', () => {
      const internal = allMarkets()
        .flatMap(askedBy)
        .filter(({ field }) => !field.hideCodes)
        .flatMap(({ market, field }) => (field.options ?? []).filter((option) => !/\d/.test(option.code)).map((option) => `${market} ${field.key}: ${option.code}`));
      expect(internal).toEqual([]);
    });

    it('words an entry of an authority’s catalogue as the authority does, in its language (QA-27)', () => {
      const reworded = ['DO']
        .flatMap((code) => askedBy(allMarkets().find((market) => market.code === code) as ReturnType<typeof allMarkets>[number]))
        .filter(({ field }) => !field.hideCodes)
        .flatMap(({ field }) => (field.options ?? []).filter((option) => option.labelKey && spanish[option.labelKey] !== option.label).map((option) => `${field.key} ${option.code}: ${option.label}`));
      expect(reworded).toEqual([]);
    });

    it('every text field carries an anchored pattern', () => {
      for (const market of allMarkets()) {
        for (const field of market.identity.fiscalFields) {
          if (field.type !== 'text') continue;
          expect(field.pattern).toBeDefined();
          expect(() => new RegExp(field.pattern as string)).not.toThrow();
        }
      }
    });

    it('the markets whose identifier differs by taxpayer kind are flagged for the form', () => {
      for (const country of ['US', 'BR', 'MX', 'AR', 'PE', 'EC', 'VE', 'DO', 'CR']) {
        expect(taxpayerKindAffectsValidation(country)).toBe(true);
      }
      for (const country of ['CO', 'CL', 'UY', 'PY', 'GT', 'PA', 'BO', 'SV', 'HN', 'NI']) {
        expect(taxpayerKindAffectsValidation(country)).toBe(false);
      }
    });
  });

  /**
   * What the authority asks of each DOCUMENT (audit 2026-12-13, F-06): the Dominican TipoIngresos
   * is an element of every e-CF and a field of every 607 line, not a property of the company.
   */
  describe('fields asked of every document', () => {
    it('the Dominican income type is one, and a market that asks nothing of a document has none', () => {
      expect(documentFiscalFieldsFor('DO').map((field) => field.key)).toEqual(['tipoIngreso']);
      expect(documentFiscalFieldsFor('US')).toEqual([]);
      expect(documentFiscalFieldsFor(null)).toEqual([]);
    });

    it('accepts a published code, leaves an unstated one to issuance, and refuses anything else', () => {
      expect(validateDocumentFiscalAttributes('DO', { tipoIngreso: '04' })).toEqual([]);
      expect(validateDocumentFiscalAttributes('DO', {})).toEqual([]);
      expect(validateDocumentFiscalAttributes('DO', { tipoIngreso: '99' }).map((error) => error.reason)).toEqual(['unknown_option']);
      // A company-level field is not something a document states.
      expect(validateDocumentFiscalAttributes('MX', { regimenFiscal: '601' }).map((error) => error.reason)).toEqual(['unexpected']);
    });

    it('declares what was stated, else what the modified document declared, else the company’s answer', () => {
      const resolve = (sources: Parameters<typeof resolveDocumentFiscalAttributes>[1]) => resolveDocumentFiscalAttributes('DO', sources);
      expect(resolve({ stated: { tipoIngreso: '04' }, inherited: { tipoIngreso: '02' }, taxpayer: { tipoIngreso: '01' } }).attributes).toEqual({ tipoIngreso: '04' });
      expect(resolve({ inherited: { tipoIngreso: '02' }, taxpayer: { tipoIngreso: '01' } }).attributes).toEqual({ tipoIngreso: '02' });
      expect(resolve({ taxpayer: { tipoIngreso: '01' } }).attributes).toEqual({ tipoIngreso: '01' });
    });

    it('never takes a code the authority does not publish, and never invents one', () => {
      const { attributes, missing } = resolveDocumentFiscalAttributes('DO', { stated: { tipoIngreso: '99' }, taxpayer: { tipoIngreso: 'x' } });
      expect(attributes).toEqual({});
      expect(missing.map((field) => field.key)).toEqual(['tipoIngreso']);
    });
  });
});
