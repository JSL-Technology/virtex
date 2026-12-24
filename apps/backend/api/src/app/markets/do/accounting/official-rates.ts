import { OfficialRateFeed, OfficialRateFormatError, OfficialRateQuote, OfficialRateRange } from '../../contracts';
import { calendarDay, positiveRate, rowsUnder, uniqueQuotes } from '../../kit/official-rates';

const CODE = 'DO-BCRD-REFERENCIA';
const FILES = 'https://cdn.bancentral.gov.do/documents/estadisticas/mercado-cambiario/documents';
const WORKBOOK = { Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

const DAY = ['Año', 'Mes', 'Día'] as const;
const MONTHS: readonly string[] = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/**
 * The columns read, by the Banco Central's own names. Left out: the Scottish pound, which is no
 * currency of its own, and the bolívar, whose unit the publication changed under the same name.
 */
const CURRENCIES: Readonly<Record<string, string>> = {
  'DOLAR ESTADOUNIDENSE': 'USD',
  EURO: 'EUR',
  'LIBRA ESTERLINA': 'GBP',
  'DOLAR CANADIENSE': 'CAD',
  'FRANCO SUIZO': 'CHF',
  'YEN JAPONES': 'JPY',
  'YUAN CHINO': 'CNY',
  'REAL BRASILENO': 'BRL',
  'DOLAR AUSTRALIANO': 'AUD',
  'CORONA DANESA': 'DKK',
  'CORONA NORUEGA': 'NOK',
  'CORONA SUECA': 'SEK',
};

/** The figures of a sheet with a year, a month and a day per row, and a column per currency. */
function quotesOf(body: string, columns: Readonly<Record<string, string>>, { from, to }: OfficialRateRange): OfficialRateQuote[] {
  const names = Object.keys(columns);
  return uniqueQuotes(
    CODE,
    rowsUnder(CODE, body, DAY, [...DAY, ...names]).flatMap((row) => {
      const [year, written, day] = DAY.map((name) => row.get(name));
      const month = MONTHS.indexOf(String(written).trim()) + 1;
      if (month === 0) throw new OfficialRateFormatError(CODE, `${JSON.stringify(written)} is not a month`);
      const publishedOn = calendarDay(CODE, Number(year), month, Number(day), 'the day of a row');
      if (publishedOn < from || publishedOn > to) return [];
      return names.flatMap((name) => {
        const value = row.get(name);
        // A currency the Banco Central did not quote that day.
        return value === null ? [] : [{ currency: columns[name], publishedOn, rate: positiveRate(CODE, value, `${name} on ${publishedOn}`) }];
      });
    }),
  );
}

/**
 * The Banco Central's reference rate, from the workbooks it publishes with the exchange market's
 * statistics every banking day.
 *
 * It is the BUYING rate, and it applies from the next day the banks open: that is what the DGII
 * publishes for tax purposes. Read against the DGII's own table of 2026, 353 of its 357 days are
 * this figure on this day.
 *
 * The dollar is also in a workbook of its own, «de referencia», which is the one the rule names: it
 * prevails. In 492 days of 2025 and 2026 the two differed once —6 March 2026, 60.3088 against
 * 60.308—, and the DGII's was the reference's.
 */
export const officialRateFeed: OfficialRateFeed = {
  code: CODE,
  country: 'DO',
  publication: 'Tasas de cambio convertibles de otras monedas',
  sheet: 'Diario',
  currencies: Object.values(CURRENCIES),
  effectiveFrom: 'next-banking-day',
  publishedAfter: { timeZone: 'America/Santo_Domingo', time: '17:30' },
  datesAhead: 0,
  maxDailyChange: 0.05,
  credentialEnv: null,
  formatEstablishedFrom: 'live-response',
  request: () => ({ url: `${FILES}/TASAS_CONVERTIBLES_OTRAS_MONEDAS.xlsx`, headers: WORKBOOK }),
  parse: (body, range) => quotesOf(body, CURRENCIES, range),
  prevailing: {
    publication: 'Tasa de cambio del dólar de referencia del mercado spot',
    sheet: 'Diaria',
    request: () => ({ url: `${FILES}/TASA_DOLAR_REFERENCIA_MC.xlsx`, headers: WORKBOOK }),
    parse: (body, range) => quotesOf(body, { Compra: 'USD' }, range),
  },
};
