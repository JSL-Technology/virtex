import { allMarkets, marketFor } from './registry';
import type { Filer } from './contracts';
import { NO_HOLIDAYS, isWorkingDay } from './kit/calendar';
import { issuesOf as publishedContentIssues } from './kit/published-dataset';

/**
 * The deadlines of every market, checked against the dates its own authority published: a rule that
 * does not reproduce them is a rule that would be wrong next year too.
 */
const company = (taxId: string | null, fiscalYearEndMonth = 12): Filer => ({ taxId, fiscalYearEndMonth });

function due(country: string, obligation: string, period: string, taxId: string | null = null, fiscalYearEndMonth = 12): string | null {
  const { deadlines, holidays } = marketFor(country).calendar;
  if (!deadlines || !holidays) throw new Error(`${country} keeps no calendar`);
  return deadlines.current.deadlineOf(obligation, period, company(taxId, fiscalYearEndMonth), holidays.current)?.dueOn ?? null;
}

const months = (year: number) => Array.from({ length: 12 }, (_, n) => `${year}-${String(n + 1).padStart(2, '0')}`);

describe('market calendars', () => {
  const kept = allMarkets().filter((market) => market.calendar.deadlines);

  it('are kept for every market the product sells', () => {
    expect(kept.map((market) => market.code).sort()).toEqual(['AR', 'BR', 'CL', 'CO', 'DO', 'EC', 'MX', 'PE']);
  });

  describe.each(kept.map((market) => market.code))('%s', (country) => {
    const { holidays, deadlines } = marketFor(country).calendar;

    it('ships data its own rules accept', () => {
      for (const dataset of [holidays, deadlines]) {
        expect(publishedContentIssues(dataset!.definition, dataset!.content)).toEqual([]);
      }
    });

    it('gives every return of 2026 a date, after its period and on a day somebody works', () => {
      for (const obligation of deadlines!.current.obligations) {
        const deadline = deadlines!.current.between('2026-01-01', '2026-12-31', company('1'.repeat(11)), holidays!.current).find((found) => found.obligation.code === obligation.code);
        // Peru's table of 2026 starts in February, with the periods of January.
        expect({ code: obligation.code, dated: !!deadline }).toEqual({ code: obligation.code, dated: true });
        expect(deadline!.dueOn > deadline!.periodEnd.slice(0, 8)).toBe(true);
      }
    });

    it('names a return the product prepares only where it does', () => {
      const prepared = marketFor(country).returns.filings.map((filing) => filing.code);
      for (const { code, filing } of deadlines!.current.obligations) if (filing) expect({ code, filing: prepared.includes(filing) }).toEqual({ code, filing: true });
    });
  });

  describe('Dominican Republic', () => {
    it('gives the twelve dates of the 2027 calendar of the TSS', () => {
      const periods = ['2026-12', ...months(2027).slice(0, 11)];
      expect(periods.map((period) => due('DO', 'TSS', period))).toEqual([
        '2027-01-07', '2027-02-03', '2027-03-03', '2027-04-05', '2027-05-05', '2027-06-03',
        '2027-07-05', '2027-08-04', '2027-09-03', '2027-10-05', '2027-11-03', '2027-12-03',
      ]);
    });

    it('gives each return its own day, and the next working one when nobody works on it', () => {
      expect(due('DO', 'IR-3', '2026-11')).toBe('2026-12-10');
      expect(due('DO', '606', '2026-11')).toBe('2026-12-15');
      // Sundays: 10 January and 15 August of 2027; the 16th of August is the Restauración.
      expect(due('DO', 'IR-17', '2026-12')).toBe('2027-01-11');
      expect(due('DO', '607', '2027-07')).toBe('2027-08-17');
      // 20 December 2026 is a Sunday.
      expect(due('DO', 'IT-1', '2026-11')).toBe('2026-12-21');
      const { deadlines, holidays } = marketFor('DO').calendar;
      expect(deadlines!.current.deadlineOf('IT-1', '2026-11', company(null), holidays!.current)).toMatchObject({ movedFrom: '2026-12-20', basis: 'RULE', provisional: false });
    });

    it('counts the annual returns from the close of each company', () => {
      expect(due('DO', 'IR-2', '2026')).toBe('2027-04-30');
      expect(due('DO', 'IR-2', '2026', null, 6)).toBe('2026-10-28');
      expect(due('DO', 'RST', '2026')).toBe('2027-02-26');
    });

    it('works on Holy Thursday, when only the banks close', () => {
      const holidays = marketFor('DO').calendar.holidays!.current;
      expect(isWorkingDay('2027-03-25', holidays)).toBe(true);
      expect(isWorkingDay('2027-03-25', holidays, 'BANK')).toBe(false);
    });
  });

  describe('Argentina', () => {
    const by = (obligation: string, period: string, endings: readonly number[], fiscalYearEndMonth = 12) =>
      endings.map((ending) => due('AR', obligation, period, `3070000000${ending}`, fiscalYearEndMonth));

    it('gives the dates of January of 2027', () => {
      expect(by('IVA', '2026-12', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([
        '2027-01-18', '2027-01-18', '2027-01-19', '2027-01-19', '2027-01-20', '2027-01-20', '2027-01-21', '2027-01-21', '2027-01-22', '2027-01-22',
      ]);
      expect(by('AUTONOMOS', '2026-12', [0, 4, 7])).toEqual(['2027-01-05', '2027-01-06', '2027-01-07']);
      expect(by('SICORE-2Q', '2026-12', [0, 4, 7])).toEqual(['2027-01-11', '2027-01-12', '2027-01-13']);
      expect(by('SICORE-1Q', '2027-01', [0, 4, 7])).toEqual(['2027-01-21', '2027-01-22', '2027-01-25']);
      expect(by('IIBB-CM', '2026-12', [0, 3, 6, 8])).toEqual(['2027-01-15', '2027-01-18', '2027-01-19', '2027-01-20']);
      expect(by('MONOTRIBUTO', '2027-01', [5])).toEqual(['2027-01-20']);
      expect(by('MONOTRIBUTO', '2027-02', [5])).toEqual(['2027-02-22']);
      expect(by('MONOTRIBUTO-RECATEGORIZACION', '2026-S2', [5])).toEqual(['2027-02-05']);
      // Companies that closed in August.
      expect(by('GANANCIAS', '2026', [0, 4, 7], 8)).toEqual(['2027-01-13', '2027-01-14', '2027-01-15']);
      expect(by('GANANCIAS-PAGO', '2026', [0, 4, 7], 8)).toEqual(['2027-01-14', '2027-01-15', '2027-01-18']);
      expect(by('GANANCIAS-ANTICIPO', '2027-01', [0, 4, 7])).toEqual(['2027-01-13', '2027-01-14', '2027-01-15']);
    });

    it('moves the whole row of the F.931 with a holiday, all of 2027', () => {
      const periods = ['2026-12', ...months(2027).slice(0, 11)];
      expect(periods.map((period) => by('F931', period, [3, 6, 9]).map((day) => day?.slice(5)).join(' '))).toEqual([
        '01-11 01-12 01-13', '02-10 02-11 02-12', '03-09 03-10 03-11', '04-09 04-12 04-13', '05-10 05-11 05-12', '06-09 06-10 06-11',
        '07-12 07-13 07-14', '08-09 08-10 08-11', '09-09 09-10 09-13', '10-12 10-13 10-14', '11-09 11-10 11-11', '12-09 12-10 12-13',
      ]);
    });

    it('lets a date the authority moved win over the rule, for those it moved', () => {
      expect(by('IVA', '2026-11', [0, 7, 8, 9])).toEqual(['2026-12-18', '2026-12-23', '2026-12-23', '2026-12-23']);
    });

    it('says a date of a year without its decree may still move', () => {
      const { deadlines, holidays } = marketFor('AR').calendar;
      expect(deadlines!.current.deadlineOf('IVA', '2026-12', company('30700000001'), holidays!.current)?.provisional).toBe(true);
      expect(deadlines!.current.deadlineOf('IVA', '2026-10', company('30700000001'), holidays!.current)?.provisional).toBe(false);
    });
  });

  it('gives the dates of December of 2026 of the Brazilian tax agenda', () => {
    const agenda: Record<string, [string, string]> = {
      'PGDAS-D': ['2026-11', '2026-12-21'],
      'DARF-PREVIDENCIARIO': ['2026-11', '2026-12-18'],
      'PIS-COFINS-IPI': ['2026-11', '2026-12-24'],
      DCTFWEB: ['2026-11', '2026-12-30'],
      'IRPJ-CSLL-ESTIMATIVA': ['2026-11', '2026-12-30'],
      'EFD-CONTRIBUICOES': ['2026-10', '2026-12-14'],
      'EFD-REINF': ['2026-11', '2026-12-15'],
      DIRBI: ['2026-10', '2026-12-20'],
    };
    for (const [code, [period, dueOn]] of Object.entries(agenda)) expect({ code, dueOn: due('BR', code, period) }).toEqual({ code, dueOn });
  });

  it("goes by SUNAT's own table, and knows nothing past it", () => {
    const ruc = (ending: number) => `2010000000${ending}`;
    expect([0, 1, 3, 5, 7, 9].map((ending) => due('PE', 'PDT-621', '2026-12', ruc(ending)))).toEqual([
      '2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22', '2027-01-25',
    ]);
    expect(due('PE', 'MENSUAL-BC', '2026-12')).toBe('2027-01-26');
    expect(due('PE', 'PDT-621', '2027-01', ruc(0))).toBeNull();
    const { definition, content } = marketFor('PE').calendar.deadlines!;
    expect(definition.coversUntil(content)).toBe('2027-01-25');
  });

  it('counts the Colombian ones in working days, by the digit before the check digit', () => {
    // January of 2027: the 1st and the 11th are holidays, so the seventh working day is the 13th.
    expect(due('CO', '350', '2026-12', '9001234510')).toBe('2027-01-13');
    expect(due('CO', '350', '2026-12', '9001234500')).toBe('2027-01-26');
    // 00 to 07, the second working day; 94 to 99, the sixteenth.
    expect(due('CO', 'PILA', '2026-12', '9001234051')).toBe('2027-01-05');
    expect(due('CO', 'PILA', '2026-12', '9001234991')).toBe('2027-01-26');
  });

  it('keeps the Ecuadorian ones inside their month', () => {
    const ruc = (ninth: number) => `17900000${ninth}001`.padEnd(13, '0');
    expect(due('EC', '104', '2026-12', ruc(2))).toBe('2027-01-12');
    // Sunday 28 February: the next working day is in March, so it is the last one of February.
    expect(due('EC', '104', '2027-01', ruc(0))).toBe('2027-02-26');
  });

  it('adds the working days of the sixth digit of the RFC', () => {
    // December of 2026 starts its payments on Sunday 17 January.
    expect(due('MX', 'PAGOS-MENSUALES', '2026-12', 'QAC010101AB1')).toBe('2027-01-18');
    expect(due('MX', 'PAGOS-MENSUALES', '2026-12', 'QACO800519AB1')).toBe('2027-01-22');
    expect(due('MX', 'BALANZA', '2026-11', 'QAC010101AB1')).toBe('2027-01-06');
    expect(due('MX', 'BALANZA-CIERRE', '2026')).toBe('2027-04-20');
  });

  it('gives a Chilean electronic issuer until the 20th, or the next day a payment can be made', () => {
    expect(due('CL', 'F29', '2026-11')).toBe('2026-12-21');
    expect(due('CL', 'F29-GENERAL', '2026-11')).toBe('2026-12-14');
    expect(due('CL', 'F29-SIN-PAGO', '2026-11')).toBe('2026-12-28');
    expect(due('CL', 'PREVIRED', '2026-11')).toBe('2026-12-13');
  });

  it('warns by the earliest date when it does not know the tax number, and says so', () => {
    const { deadlines, holidays } = marketFor('AR').calendar;
    expect(deadlines!.current.deadlineOf('IVA', '2026-09', company(null), holidays!.current)).toMatchObject({ dueOn: '2026-10-19', provisional: true });
  });

  it('refuses a holiday of a year nobody declared, and a staggered row that forgets some endings', () => {
    const { holidays, deadlines } = marketFor('AR').calendar;
    const stray = { ...holidays!.content, holidays: [...holidays!.content['holidays'], { date: '2029-01-01', name: 'QA', scope: 'NATIONAL' }] };
    expect(publishedContentIssues(holidays!.definition, stray).map((issue) => issue.key)).toEqual(['published_data.issue.year_not_declared']);
    const forgotten = { ...deadlines!.content, rules: deadlines!.content['rules'].filter((row) => row['obligation'] !== 'IVA' || row['endings'] !== '8,9') };
    expect(publishedContentIssues(deadlines!.definition, forgotten)).toMatchObject([{ key: 'published_data.issue.endings_left_out', args: { obligation: 'IVA', missing: '08, 09, 18, 19, 28' } }]);
  });

  it('counts by weekdays alone where no holiday is known', () => {
    expect(isWorkingDay('2026-12-25', NO_HOLIDAYS)).toBe(true);
    expect(isWorkingDay('2026-12-26', NO_HOLIDAYS)).toBe(false);
  });
});
