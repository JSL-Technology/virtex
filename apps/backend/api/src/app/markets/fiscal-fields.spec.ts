import {
  buyerFiscalFieldProblems,
  buyerFiscalFieldsFor,
  normalizeBuyerFiscalFields,
  validateBuyerFiscalFields,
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
        for (const field of [...market.identity.fiscalFields, ...market.identity.buyerFiscalFields]) {
          if (field.type !== 'select') continue;
          expect(field.options?.length).toBeGreaterThan(0);
          for (const option of field.options ?? []) {
            expect(option.code.trim()).not.toEqual('');
            expect(option.label.trim()).not.toEqual('');
          }
        }
      }
    });

    /** Every field any screen asks, of the company, of a buyer, of a purchase or of a product. */
    const askedBy = (market: ReturnType<typeof allMarkets>[number]) =>
      [
        ...market.identity.fiscalFields,
        ...market.identity.buyerFiscalFields,
        ...market.purchases.fiscalAttributes,
        ...(market.taxes.excise?.productFields ?? []),
      ].map((field) => ({ market: market.code, field }));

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
        for (const field of [...market.identity.fiscalFields, ...market.identity.buyerFiscalFields]) {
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
  /**
   * What the authority has the issuer state about its buyer (L-8b3b): AFIP's receiver VAT condition
   * under RG 5616. The builders sent nothing, and the numbering read the condition as «not
   * registered», so every A was issued as a B.
   */
  describe('fields asked of the buyer', () => {
    it('Argentina asks the receiver VAT condition, with the eleven codes AFIP publishes', () => {
      const [condition] = buyerFiscalFieldsFor('AR');
      expect(condition.key).toBe('condicionIva');
      expect(condition.required).toBe(true);
      expect((condition.options ?? []).map((option) => option.code)).toEqual(['1', '4', '5', '6', '7', '8', '9', '10', '13', '15', '16']);
      expect(buyerFiscalFieldsFor('DO')).toEqual([]);
      expect(buyerFiscalFieldsFor(null)).toEqual([]);
    });

    it('refuses a buyer with no condition, one AFIP does not publish, and a key nobody asked', () => {
      expect(validateBuyerFiscalFields('AR', { kind: 'company', taxId: '30709876542' }, { condicionIva: '1' })).toEqual([]);
      expect(validateBuyerFiscalFields('AR', { kind: null, taxId: null }, {}).map((error) => error.reason)).toEqual(['required']);
      expect(validateBuyerFiscalFields('AR', { kind: 'individual', taxId: '20123456786' }, { condicionIva: '2' }).map((error) => error.reason)).toEqual(['unknown_option']);
      expect(validateBuyerFiscalFields('DO', { kind: 'company', taxId: '101000001' }, { condicionIva: '1' }).map((error) => error.reason)).toEqual(['unexpected']);
    });

    it('stores only what the market asks, trimmed', () => {
      expect(normalizeBuyerFiscalFields('AR', 'company', { condicionIva: ' 6 ', giro: 'x' })).toEqual({ condicionIva: '6' });
      expect(normalizeBuyerFiscalFields('US', 'company', { condicionIva: '6' })).toEqual({});
    });

    it('at issue, names what the frozen buyer lacks, and not a key the market stopped asking', () => {
      expect(buyerFiscalFieldProblems('AR', { kind: 'company', taxId: '30709876542' }, {}).map((error) => `${error.key}:${error.reason}`)).toEqual(['condicionIva:required']);
      expect(buyerFiscalFieldProblems('DO', { kind: 'company', taxId: '101000001' }, { condicionIva: '1' })).toEqual([]);
    });

    it('every market’s default customer answers its buyer fields', () => {
      // «Consumidor final» states no tax ID: it is the buyer of a sale to no one in particular.
      const unanswered = allMarkets().flatMap((market) =>
        validateBuyerFiscalFields(market.code, { kind: null, taxId: null }, market.documents.defaultCustomer.fiscalProfile).map(
          (error) => `${market.code} ${error.key}: ${error.reason}`,
        ),
      );
      expect(unanswered).toEqual([]);
    });

    /**
     * The SII's giro is the receptor's of a factura, and every Chilean DTE names a RUT (L-8b3c): a
     * buyer that states one answers it, one that states none — its «Consumidor final» — is asked no
     * giro it does not have, and a document is never numbered without it.
     */
    it('asks the Chilean giro of a buyer that states a RUT, and of no one else', () => {
      const reasons = (taxId: string | null, values: Record<string, string>) =>
        validateBuyerFiscalFields('CL', { kind: 'company', taxId }, values).map((error) => `${error.key}:${error.reason}`);
      expect(reasons('76086428-5', {})).toEqual(['giro:required']);
      expect(reasons('76086428-5', { giro: 'Comercio al por mayor' })).toEqual([]);
      expect(reasons(null, {})).toEqual([]);
      expect(reasons('  ', {})).toEqual([]);
      // Answered without a RUT, it is still held to the authority's shape.
      expect(reasons(null, { giro: 'X' })).toEqual(['giro:bad_format']);
      expect(buyerFiscalFieldProblems('CL', { kind: 'company', taxId: '76086428-5' }, {}).map((error) => error.label)).toEqual(['Giro comercial']);
    });

    /**
     * The NF-e's destinatário states its standing before the ICMS (`indIEDest`) and, as a
     * contribuinte, its Inscrição Estadual (L-8b3d). Whether the IE is asked follows the standing
     * (`dependsOn`): required of a contribuinte, refused of an isento, free for a não contribuinte.
     */
    it('asks the Brazilian buyer its ICMS standing, and its IE as that standing requires', () => {
      const reasons = (taxId: string | null, values: Record<string, string>) =>
        validateBuyerFiscalFields('BR', { kind: 'company', taxId }, values).map((error) => `${error.key}:${error.reason}`);
      expect(buyerFiscalFieldsFor('BR').map((field) => field.key)).toEqual(['indicadorIE', 'inscricaoEstadual']);
      expect((buyerFiscalFieldsFor('BR')[0].options ?? []).map((option) => option.code)).toEqual(['1', '2', '9']);

      expect(reasons('98765432000110', {})).toEqual(['indicadorIE:required']);
      expect(reasons('98765432000110', { indicadorIE: '1' })).toEqual(['inscricaoEstadual:required']);
      expect(reasons('98765432000110', { indicadorIE: '1', inscricaoEstadual: '86.321.140' })).toEqual([]);
      expect(reasons('98765432000110', { indicadorIE: '2' })).toEqual([]);
      expect(reasons('98765432000110', { indicadorIE: '2', inscricaoEstadual: '86321140' })).toEqual(['inscricaoEstadual:not_applicable']);
      expect(reasons('98765432000110', { indicadorIE: '9' })).toEqual([]);
      expect(reasons('98765432000110', { indicadorIE: '9', inscricaoEstadual: '86321140' })).toEqual([]);
      expect(reasons('98765432000110', { indicadorIE: '1', inscricaoEstadual: '8' })).toEqual(['inscricaoEstadual:bad_format']);
      expect(reasons('98765432000110', { indicadorIE: '1', inscricaoEstadual: '123456789012345' })).toEqual(['inscricaoEstadual:bad_format']);
      // A buyer with no CPF or CNPJ is issued no NF-e, and is asked nothing.
      expect(reasons(null, {})).toEqual([]);
      // What it did not ask is not stored, and a refused answer is not stored either.
      expect(normalizeBuyerFiscalFields('BR', 'company', { indicadorIE: ' 1 ', inscricaoEstadual: ' 86.321.140 ' })).toEqual({
        indicadorIE: '1',
        inscricaoEstadual: '86.321.140',
      });
    });

    /**
     * The DIAN's document states each party's responsibilities (`TaxLevelCode`, table 13.2.6.1) and
     * the tax it is responsible for (`TaxScheme`, table 13.2.6.2), the adquiriente's included
     * (L-8b3e). `R-99-PN` («No aplica – Otros») is what a party states when it holds none of the
     * others: it stands alone.
     */
    it('asks the Colombian buyer its responsibilities and its tax scheme, and «No aplica – Otros» alone', () => {
      const reasons = (taxId: string | null, values: Record<string, unknown>) =>
        validateBuyerFiscalFields('CO', { kind: 'company', taxId }, values).map((error) => `${error.key}:${error.reason}`);
      expect(buyerFiscalFieldsFor('CO').map((field) => field.key)).toEqual(['responsabilidadesFiscales', 'tributo']);
      expect((buyerFiscalFieldsFor('CO')[1].options ?? []).map((option) => `${option.code} ${option.label}`)).toEqual(['01 IVA', '04 INC', 'ZA IVA e INC', 'ZZ No aplica']);

      expect(reasons('9016543213', {})).toEqual(['responsabilidadesFiscales:required', 'tributo:required']);
      expect(reasons('9016543213', { responsabilidadesFiscales: 'O-13,O-23', tributo: '01' })).toEqual([]);
      expect(reasons('9016543213', { responsabilidadesFiscales: ['O-15'], tributo: 'ZZ' })).toEqual([]);
      expect(reasons('9016543213', { responsabilidadesFiscales: 'R-99-PN', tributo: 'ZZ' })).toEqual([]);
      expect(reasons('9016543213', { responsabilidadesFiscales: 'O-13,R-99-PN', tributo: '01' })).toEqual(['responsabilidadesFiscales:not_combinable']);
      expect(reasons('9016543213', { responsabilidadesFiscales: 'O-13,O-99', tributo: '01' })).toEqual(['responsabilidadesFiscales:unknown_option']);
      expect(reasons('9016543213', { responsabilidadesFiscales: 'O-13', tributo: '03' })).toEqual(['tributo:unknown_option']);
      // A buyer with no document — the consumidor final — is asked nothing.
      expect(reasons(null, {})).toEqual([]);
      // The company answers the same tables, with the same rule.
      expect(validateFiscalFields('CO', 'company', { responsabilidadesFiscales: 'R-99-PN,O-47', tributo: '04' }).map((error) => error.reason)).toEqual(['not_combinable']);
      // Stored comma-separated and in order, as any multi-valued answer.
      expect(normalizeBuyerFiscalFields('CO', 'company', { responsabilidadesFiscales: ['O-23', 'O-13'], tributo: ' ZA ' })).toEqual({
        responsabilidadesFiscales: 'O-13,O-23',
        tributo: 'ZA',
      });
    });

    /**
     * The CFDI states its receiver's régimen fiscal and the use it gives the comprobante (L-8b3f),
     * as SAT's `c_UsoCFDI` (`catCFDI_V_4_20261231.xls`) binds them: a use applies to a kind of
     * person (CFDI40161) and admits only some receiver regimes (column «Régimen Fiscal Receptor»).
     */
    it('asks the Mexican receiver its regime and its use, and refuses a use its kind or regime does not admit', () => {
      const reasons = (kind: 'company' | 'individual', taxId: string | null, values: Record<string, string>) =>
        validateBuyerFiscalFields('MX', { kind, taxId }, values).map((error) => `${error.key}:${error.reason}`);
      expect(buyerFiscalFieldsFor('MX').map((field) => field.key)).toEqual(['regimenFiscal', 'usoCfdi']);
      const uses = buyerFiscalFieldsFor('MX')[1].options ?? [];
      // The 22 uses of an ingreso or an egreso: not CP01 (a recibo de pago) nor CN01 (a nómina).
      expect(uses.map((option) => option.code)).toEqual([
        'G01', 'G02', 'G03', 'I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07', 'I08',
        'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09', 'D10', 'S01',
      ]);
      // The catalogue's column, for three of them; a regime it ended (`623`) is in none.
      const admits = (code: string) => uses.find((option) => option.code === code)?.onlyWith?.codes;
      expect(admits('G03')).toEqual(['601', '603', '606', '612', '620', '621', '622', '624', '625', '626']);
      expect(admits('D01')).toEqual(['605', '606', '607', '608', '611', '612', '614', '615', '625']);
      expect(admits('G02')).toContain('616');
      expect(uses.filter((option) => option.onlyWith?.codes.includes('623'))).toEqual([]);

      expect(reasons('company', 'DEM010203AB5', {})).toEqual(['regimenFiscal:required', 'usoCfdi:required']);
      expect(reasons('company', 'DEM010203AB5', { regimenFiscal: '601', usoCfdi: 'G03' })).toEqual([]);
      // Both are wrong, and both are said, as the SAT says both (CFDI40158 and CFDI40161).
      expect(reasons('company', 'DEM010203AB5', { regimenFiscal: '605', usoCfdi: 'G03' })).toEqual(['regimenFiscal:unknown_option', 'usoCfdi:not_applicable']);
      expect(reasons('company', 'DEM010203AB5', { regimenFiscal: '601', usoCfdi: 'D01' })).toEqual(['usoCfdi:unknown_option']);
      expect(reasons('individual', 'PELA800101AB1', { regimenFiscal: '605', usoCfdi: 'D01' })).toEqual([]);
      expect(reasons('individual', 'PELA800101AB1', { regimenFiscal: '605', usoCfdi: 'G03' })).toEqual(['usoCfdi:not_applicable']);
      expect(reasons('individual', 'PELA800101AB1', { regimenFiscal: '616', usoCfdi: 'G03' })).toEqual(['usoCfdi:not_applicable']);
      expect(reasons('individual', 'PELA800101AB1', { regimenFiscal: '616', usoCfdi: 'S01' })).toEqual([]);
      expect(reasons('company', 'DEM010203AB5', { regimenFiscal: '623', usoCfdi: 'G03' })).toEqual(['regimenFiscal:unknown_option', 'usoCfdi:not_applicable']);
      // A receiver with no RFC is issued no CFDI here, and is asked nothing.
      expect(reasons('company', null, {})).toEqual([]);
      // The company answers the same catalogue of regimes.
      expect(validateFiscalFields('MX', 'company', { regimenFiscal: '623' }).map((error) => error.reason)).toEqual(['unknown_option']);
    });

    it('an option that follows another answer names a field of the market, answered before it, and codes that field offers', () => {
      for (const market of allMarkets()) {
        for (const fields of [market.identity.fiscalFields, market.identity.buyerFiscalFields]) {
          for (const field of fields) {
            for (const option of (field.options ?? []).filter((candidate) => candidate.onlyWith)) {
              const condition = option.onlyWith!;
              const decider = fields.find((candidate) => candidate.key === condition.key);
              expect({ market: market.code, field: field.key, option: option.code, decider: decider?.key }).toEqual({ market: market.code, field: field.key, option: option.code, decider: condition.key });
              const codes = (decider?.options ?? []).map((candidate) => candidate.code);
              expect({ option: option.code, unknown: condition.codes.filter((code) => !codes.includes(code)) }).toEqual({ option: option.code, unknown: [] });
              expect(fields.indexOf(decider!)).toBeLessThan(fields.indexOf(field));
            }
          }
        }
      }
    });

    it('an option that stands alone belongs to a field that admits several, and never is the only option', () => {
      for (const market of allMarkets()) {
        for (const field of [...market.identity.fiscalFields, ...market.identity.buyerFiscalFields]) {
          const alone = (field.options ?? []).filter((option) => option.exclusive);
          if (!alone.length) continue;
          expect({ market: market.code, field: field.key, multiple: field.multiple }).toEqual({ market: market.code, field: field.key, multiple: true });
          expect((field.options ?? []).length).toBeGreaterThan(alone.length);
        }
      }
    });

    it('a field that follows another names one the market asks, and answers none of the same codes both ways', () => {
      for (const market of allMarkets()) {
        const fields = [...market.identity.fiscalFields, ...market.identity.buyerFiscalFields];
        for (const field of fields.filter((candidate) => candidate.dependsOn)) {
          const dependency = field.dependsOn!;
          const decider = fields.find((candidate) => candidate.key === dependency.key);
          expect({ market: market.code, field: field.key, decider: decider?.key }).toEqual({ market: market.code, field: field.key, decider: dependency.key });
          const codes = (decider?.options ?? []).map((option) => option.code);
          expect([...dependency.requiredFor, ...dependency.refusedFor].filter((code) => !codes.includes(code))).toEqual([]);
          expect(dependency.requiredFor.filter((code) => dependency.refusedFor.includes(code))).toEqual([]);
          // The field it follows is answered first, so the form can ask it after.
          expect(fields.indexOf(decider!)).toBeLessThan(fields.indexOf(field));
        }
      }
    });
  });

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
