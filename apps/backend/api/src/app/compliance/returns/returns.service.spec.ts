import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ReturnsService } from './returns.service';
import { GenerateReturnQueryDto, returnOptionsOf } from '../dto/return-query.dto';
import type { ReturnSalesRecord } from '../../markets/contracts';
import { RequestNotice, collectNotices } from '../../i18n/request-notices';

/**
 * The door every market's returns go through.
 *
 * What a filing is called, what it carries and what it asks for is the market's
 * (`markets/<cc>/returns.ts`); this checks the part that is the same everywhere — resolving the
 * filing from the company's own market, and the options its authority declares.
 */
describe('ReturnsService — one door for every market', () => {
  const organizationOf = (country: string, emissionMode: string | null = 'BOTH', policy: string | null = null, fiscalProfile: Record<string, string> = {}) =>
    ({
      findOne: jest.fn().mockResolvedValue({ id: 'org-1', country, taxId: '131190317', legalName: 'QA', fiscalProfile }),
      // The company's settings: its emission mode, and whether it takes the dispensations (R-19).
      manager: {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('return_dispensations')) return policy ? [{ policy }] : [];
          return emissionMode ? [{ mode: emissionMode }] : [];
        }),
      },
    }) as never;

  /** What the taxpayers' registry answers of the numbers a file names; by default, none is unlisted. */
  const lookupMany = jest.fn(async (_country: string, _taxIds: readonly string[]) => new Map<string, unknown>());
  const taxpayers = { lookupMany } as never;

  const datasetOf = (sales: ReturnSalesRecord[] = []) => ({
    of: jest.fn(() => ({
      filer: { taxId: '131190317', legalName: 'QA', country: 'DO', fiscalProfile: { tipoIngreso: '01' } },
      period: { year: 2026, month: 8, from: '2026-08-01', to: '2026-08-31' },
      sales: async () => sales,
      purchases: async () => [],
      foreignPurchases: async () => [],
      accounts: async () => [],
      journals: async () => [],
      payslips: async () => [],
      employeeEvents: async () => [],
      withholdingsSuffered: async () => [],
    })),
  });
  const datasets = datasetOf() as never;

  const service = (country: string, emissionMode: string | null = 'BOTH', policy: string | null = null, data: never = datasets) =>
    new ReturnsService(organizationOf(country, emissionMode, policy), data, taxpayers);

  /** An e-CF the DGII accepted; without an income type, the 607 cannot carry it. */
  const acceptedSale = (overrides: Partial<ReturnSalesRecord> = {}): ReturnSalesRecord => ({
    fiscalAttributes: { tipoIngreso: '01' },
    fiscalNumber: 'E310000000001',
    documentType: 'E31',
    issueDate: '2026-08-15',
    counterpartyTaxId: '199234561',
    counterpartyDocumentType: null,
    counterpartyDocumentCountry: null,
    counterpartyName: 'Cliente SRL',
    modifiedFiscalNumber: null,
    netAmount: 1000,
    taxAmount: 180,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    withheldOn: null,
    settlement: { cash: 1180, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
    annulled: false,
    annulmentCode: null,
    annulmentReason: null,
    origin: 'DOCUMENT',
    authority: 'ACCEPTED',
    ...overrides,
  });

  it('says which filings the company is not asked for, as it is set up, and why', async () => {
    const dispensed = (await service('DO', 'ELECTRONIC').available('org-1')).filter((filing) => filing.dispensation);
    expect(dispensed.map((filing) => filing.code)).toEqual(['607', '608']);
    // The calendar has read no comprobante: it speaks of the set-up, not of what the DGII received.
    expect(dispensed[0].dispensation?.messageKey).toBe('returns.do.dispensed_electronic_only');
    expect((await service('DO', 'BOTH').available('org-1')).some((filing) => filing.dispensation)).toBe(false);
  });

  describe('a company that declines the dispensations (R-19)', () => {
    // Its accountant files the 607 and the 608 regardless — a practice some keep while the DGII's
    // position is a help-desk answer and not a published norm. The product used to decide for them.
    it('is offered every filing as owed', async () => {
      const filings = await service('DO', 'ELECTRONIC', 'IGNORE').available('org-1');
      expect(filings.some((filing) => filing.dispensation)).toBe(false);
    });

    it('gets the file without a dispensation beside it', async () => {
      const generated = await service('DO', 'ELECTRONIC', 'IGNORE', datasetOf([acceptedSale()]) as never).generate('org-1', '607', {
        year: 2026,
        month: 8,
      });
      expect(generated.dispensation).toBeNull();
      expect(generated.records).toBe(1);
    });

    it('is told the dispensation again once it takes it back', async () => {
      const generated = await service('DO', 'ELECTRONIC', 'APPLY', datasetOf([acceptedSale()]) as never).generate('org-1', '607', {
        year: 2026,
        month: 8,
      });
      expect(generated.dispensation).toMatchObject({ messageKey: 'returns.do.dispensed_electronic_issuer' });
    });
  });

  describe('the parties a file names that the registry does not list (ADR-0034)', () => {
    const source = { authority: 'DGII', publication: 'QA', versionId: 7, publishedOn: '2026-12-19' };
    const generating = async (code: string, sales: ReturnSalesRecord[]) => {
      const notices: RequestNotice[] = [];
      await collectNotices(notices, () => service('DO', 'BOTH', 'IGNORE', datasetOf(sales) as never).generate('org-1', code, { year: 2026, month: 8 }));
      return notices;
    };
    beforeEach(() => {
      lookupMany.mockClear();
      lookupMany.mockImplementation(async (_country, taxIds) => new Map(taxIds.map((taxId) => [taxId, { outcome: taxId === '199234561' ? 'NOT_LISTED' : 'REGISTERED', source }])));
    });
    afterEach(() => void lookupMany.mockImplementation(async () => new Map()));

    it('are named beside the file, which is produced all the same', async () => {
      expect(await generating('607', [acceptedSale(), acceptedSale({ fiscalNumber: 'E310000000002', counterpartyTaxId: '199000013', counterpartyName: 'QA-Listado SRL' })])).toEqual([
        { code: 'RETURN_NUMBERS_NOT_LISTED', messageKey: 'compliance.return_numbers_not_listed', messageParams: { count: 1, numbers: '199234561 (Cliente SRL)', authority: 'DGII', date: '2026-12-19' } },
      ]);
    });

    it('are asked about once each, and never a buyer abroad', async () => {
      await generating('607', [acceptedSale(), acceptedSale({ fiscalNumber: 'E310000000002' })]);
      expect(lookupMany.mock.calls).toEqual([['DO', ['199234561']]]);
    });

    it('are not asked about for a file that names nobody', async () => {
      await generating('608', [acceptedSale()]);
      expect(lookupMany).not.toHaveBeenCalled();
    });
  });

  describe('a dispensed filing whose file cannot be built (QA-13)', () => {
    // An all-e-CF month with a comprobante the 607 cannot carry: the 607 refused, and the company never
    // learned that the DGII does not ask for it — it was told to correct a document it need not file.
    const unbuildable = () => datasetOf([acceptedSale({ fiscalAttributes: {} })]) as never;

    it('says it is not owed, and why the copy for review cannot be produced', async () => {
      await expect(service('DO', 'ELECTRONIC', null, unbuildable()).generate('org-1', '607', { year: 2026, month: 8 })).rejects.toMatchObject({
        status: 422,
        messageKey: 'compliance.return_dispensed_not_buildable',
        params: {
          dispensation: { messageKey: 'returns.do.dispensed_electronic_issuer', params: { code: '607' } },
          reason: {
            messageKey: 'compliance.report_607_record_incomplete',
            params: { count: 1, documents: 'E310000000001 (5)' },
          },
        },
      });
    });

    it('refuses as before for a company that declines the dispensation', async () => {
      await expect(service('DO', 'ELECTRONIC', 'IGNORE', unbuildable()).generate('org-1', '607', { year: 2026, month: 8 })).rejects.toMatchObject({
        messageKey: 'compliance.report_607_record_incomplete',
      });
    });
  });

  describe('a company under a tax regime of its own (R-11)', () => {
    const PROFILE = { regimenTributario: 'RST_COMPRAS' };
    const underRst = () => {
      const data = { of: jest.fn((scope: { year: number }) => ({ ...datasetOf().of(), filer: { taxId: '199246756', legalName: 'QA', country: 'DO', fiscalProfile: PROFILE }, period: { year: scope.year, month: 12, from: `${scope.year}-01-01`, to: `${scope.year}-12-31` } })) };
      return new ReturnsService(organizationOf('DO', 'BOTH', null, PROFILE), data as never, taxpayers);
    };

    it('is offered its annual return, with the options of its own form, and told what that return replaces', async () => {
      const filings = await underRst().available('org-1');
      const annual = filings.find((filing) => filing.code === 'RST');
      expect(annual).toMatchObject({ periodicity: 'ANNUAL', closingMonths: [12], dispensation: null });
      expect(annual?.options.filter((option) => option.required).map((option) => [option.name, option.kind])).toEqual([
        ['margenBruto', 'PERCENT'],
        ['porcentajeGravadoItbis', 'PERCENT'],
      ]);
      expect(annual?.options.map((option) => option.name)).not.toContain('tasaEfectiva');
      expect(filings.find((filing) => filing.code === 'IT-1')?.dispensation).toMatchObject({ messageKey: 'returns.do.dispensed_simplified_regime' });
      expect(filings.find((filing) => filing.code === 'IR-17')?.dispensation).toBeNull();
    });

    it('is not offered to a company under the ordinary one, which is told why if it asks', async () => {
      expect((await service('DO').available('org-1')).map((filing) => filing.code)).not.toContain('RST');
      await expect(service('DO').generate('org-1', 'RST', { year: 2026, month: 12 })).rejects.toMatchObject({
        status: 422,
        messageKey: 'returns.do.rst_not_under_regime',
      });
    });

    it('reads a percentage from 0 to 100, and refuses what could be read two ways', async () => {
      const annual = (margenBruto: string) =>
        underRst().generate('org-1', 'RST', { year: 2026, month: 12 }, { margenBruto, porcentajeGravadoItbis: '60 %' });
      expect((await annual('6.19')).body).toContain('8|Margen bruto de comercialización, % (Norma General 07-14, Anexo D)|6.19|');
      for (const value of ['6,19', '-1', '101', '6.12345', 'seis']) {
        await expect(annual(value)).rejects.toMatchObject({
          status: 400,
          messageKey: 'compliance.return_option_percent_expected',
          params: { option: { messageKey: 'returns.do.option.rst_gross_margin' }, value },
        });
      }
    });

    it('refuses an option of another form', async () => {
      await expect(underRst().generate('org-1', 'RST', { year: 2026, month: 12 }, { tasaEfectiva: '1' })).rejects.toMatchObject({
        messageKey: 'compliance.return_option_not_declared',
      });
    });
  });

  it('decides a built period from its own comprobantes, and still produces the file', async () => {
    const generated = await service('DO', 'ELECTRONIC').generate('org-1', '607', { year: 2026, month: 8 });
    expect(generated.dispensation).toMatchObject({ params: { code: '607' } });
    expect(generated.body).toContain('607');
    // A filing no market rule dispenses is owed.
    expect((await service('DO', 'ELECTRONIC').generate('org-1', '606', { year: 2026, month: 8 })).dispensation).toBeNull();
  });

  it('offers what the company’s own market files, and nothing else', async () => {
    expect((await service('DO').available('org-1')).map((filing) => filing.code)).toEqual([
      '606',
      '607',
      '607-FC',
      '608',
      '609',
      'IT-1',
      'IR-17',
      'IR-3',
      'ANTICIPO-ISR',
      'IR-2',
      'IR-1',
      '623',
      'novedades',
      'suir',
    ]);
    expect((await service('MX').available('org-1')).map((filing) => filing.code)).toEqual(['catalogo', 'balanza', 'polizas']);
    // A market the product files nothing for says so with an empty list, not with an empty file.
    expect(await service('CO').available('org-1')).toEqual([]);
  });

  it('builds a filing of this market, with the name its authority gives the file', async () => {
    const generated = await service('DO').generate('org-1', '607', { year: 2026, month: 8 });

    expect(generated.fileName).toBe('DGII_F_607_131190317_202608.txt');
    expect(generated.mediaType).toContain('text/plain');
    expect(generated.body).toBe('607|131190317|202608|0');
    expect(generated.records).toBe(0);
    expect(generated.tracked).toBe(true);
  });

  it('refuses a filing whose permission the reader does not hold, and offers it to one who does', async () => {
    // The Dominican social-security files name every employee, their NSS and their salary: the
    // right to read a sales return is not the right to read that.
    await expect(service('DO').generate('org-1', 'suir', { year: 2026, month: 8 })).rejects.toMatchObject({
      messageKey: 'compliance.return_needs_permission',
      // By the name on its card, never by its code: the message said «suir» (QA-23).
      params: { filing: { messageKey: 'returns.do.suir' } },
      status: 403,
    });

    await expect(
      service('DO').generate('org-1', 'suir', { year: 2026, month: 8 }, {}, ['payroll:view']),
    ).rejects.toMatchObject({ messageKey: 'returns.do.tss_requires_approved_run' });
  });

  it.each([
    ['the tenant administrator', ['*']],
    ['a holder of every payroll right', ['payroll:*']],
  ])('lets %s take the payroll filings, as the rest of the API does (QA-12)', async (_who, held) => {
    // The check compared the exact string, so the administrator — the one person sure to hold every
    // right — was refused the IR-3, the SUIR and the Novedades with a 403 naming `payroll:view`.
    for (const code of ['suir', 'novedades', 'IR-3']) {
      await expect(service('DO').generate('org-1', code, { year: 2026, month: 8 }, {}, held)).rejects.not.toMatchObject({
        messageKey: 'compliance.return_needs_permission',
      });
    }
  });

  it('still refuses a payroll filing to a wildcard over another module', async () => {
    await expect(
      service('DO').generate('org-1', 'suir', { year: 2026, month: 8 }, {}, ['sales:*', 'accounting:*']),
    ).rejects.toMatchObject({ messageKey: 'compliance.return_needs_permission', status: 403 });
  });

  it('says what each filing needs, so a screen offers only what its reader may take', async () => {
    const filings = await service('DO').available('org-1');
    expect(filings.find((filing) => filing.code === 'suir')?.permission).toBe('payroll:view');
    expect(filings.find((filing) => filing.code === '607')?.permission).toBeNull();
  });

  it('asks an annual filing for its fiscal year by the closing month, and refuses a month no year closes in', async () => {
    await expect(service('DO').generate('org-1', '623', { year: 2026, month: 7 })).rejects.toMatchObject({
      messageKey: 'compliance.return_closing_month_invalid',
      params: { filing: { messageKey: 'returns.do.623' }, months: '3, 6, 9, 12' },
    });
    (datasets as unknown as { of: jest.Mock }).of.mockClear();
    // The fake dataset has nothing withheld: the 623 refuses, after the year was asked for.
    await expect(service('DO').generate('org-1', '623', { year: 2026, month: 3 })).rejects.toMatchObject({
      messageKey: 'compliance.do.report_623_filer_invalid',
    });
    expect((datasets as unknown as { of: jest.Mock }).of).toHaveBeenCalledWith(expect.objectContaining({ year: 2026, month: 3, months: 12 }));
    const view = (await service('DO').available('org-1')).find((filing) => filing.code === '623');
    expect(view).toMatchObject({ periodicity: 'ANNUAL', closingMonths: [3, 6, 9, 12], tracked: false });
  });

  it('answers 404 for a filing this market does not have', async () => {
    // A Mexican tenant asking for a 607 is asking for a document that does not exist for them, and
    // a plausible-looking file that means nothing to their authority is the worse answer.
    await expect(service('MX').generate('org-1', '607', { year: 2026, month: 8 })).rejects.toMatchObject({
      messageKey: 'compliance.return_not_filed_in_this_market',
      status: 404,
    });
  });

  describe('the options an authority asks for', () => {
    const balanza = (options: Record<string, string>) =>
      service('MX').generate('org-1', 'balanza', { year: 2026, month: 8 }, options);

    it('refuses one the filing does not declare, rather than ignoring it', async () => {
      // A caller that sent it believes they said something.
      await expect(balanza({ tipoDeEnvio: 'C' })).rejects.toMatchObject({
        messageKey: 'compliance.return_option_not_declared',
        status: 400,
      });
    });

    it('refuses a value outside the published ones, and a date that is not one', async () => {
      await expect(balanza({ tipoEnvio: 'X' })).rejects.toMatchObject({
        messageKey: 'compliance.return_option_value_not_allowed',
      });
      await expect(balanza({ fechaModBal: '15/07/2026' })).rejects.toMatchObject({
        messageKey: 'compliance.return_option_date_expected',
      });
    });

    it('accepts the ones it declares, and treats an empty value as unsaid', async () => {
      await expect(balanza({ tipoEnvio: 'C', fechaModBal: '2026-07-15' })).resolves.toMatchObject({ code: 'balanza' });
      await expect(balanza({ tipoEnvio: '' })).resolves.toMatchObject({ code: 'balanza' });
    });
  });

  describe('an amount the taxpayer states (R-10)', () => {
    // Added to what the return liquidates: read strictly, and handed to the generator in one form.
    const it1 = (options: Record<string, string>) => service('DO').generate('org-1', 'IT-1', { year: 2026, month: 8 }, options);

    it('reads thousands commas and a decimal point, as a person types an amount', async () => {
      const generated = await it1({ saldoAFavorAnterior: '12,500.5' });
      expect(generated.body).toContain('29|Saldo a favor anterior|12500.50');
    });

    it.each(['1.500,00', '-200', '12abc', '1,50', '10.505'])('refuses «%s» rather than read it loosely', async (value) => {
      await expect(it1({ saldoAFavorAnterior: value })).rejects.toMatchObject({
        status: 400,
        messageKey: 'compliance.return_option_amount_expected',
        // By the name the screen gives it, not the parameter's.
        params: { option: { messageKey: 'returns.do.option.it1_prior_credit' }, value },
      });
    });

    it('checks the advance and the income-tax returns\' amounts the same way', async () => {
      await expect(
        service('DO').generate('org-1', 'ANTICIPO-ISR', { year: 2026, month: 8 }, { ingresosBrutosAnterior: '1.000,00', impuestoLiquidadoAnterior: '10' }),
      ).rejects.toMatchObject({ messageKey: 'compliance.return_option_amount_expected' });
    });
  });

  describe('the query the door accepts', () => {
    const parse = (query: Record<string, unknown>) => {
      const dto = plainToInstance(GenerateReturnQueryDto, query);
      return { dto, errors: validateSync(dto).map((error) => error.property) };
    };

    it('reads the period and the options as `name:value` pairs', () => {
      const { dto, errors } = parse({ year: '2026', month: '8', option: ['tipoEnvio:C', 'fechaModBal:2026-07-15'] });

      expect(errors).toEqual([]);
      expect(dto.year).toBe(2026);
      expect(returnOptionsOf(dto)).toEqual({ tipoEnvio: 'C', fechaModBal: '2026-07-15' });
    });

    it('reads a single pair sent once, which is how a query string carries one', () => {
      const { dto, errors } = parse({ year: 2026, month: 8, option: 'tipoEnvio:C' });
      expect(errors).toEqual([]);
      expect(returnOptionsOf(dto)).toEqual({ tipoEnvio: 'C' });
    });

    it('refuses a period outside the calendar and a pair that is not one', () => {
      expect(parse({ year: 2026, month: 13 }).errors).toEqual(['month']);
      expect(parse({ year: 1999, month: 1 }).errors).toEqual(['year']);
      expect(parse({ year: 2026, month: 1, option: ['no-separator'] }).errors).toEqual(['option']);
      expect(parse({ year: 2026, month: 1, option: Array(11).fill('a:b') }).errors).toEqual(['option']);
    });
  });
});
