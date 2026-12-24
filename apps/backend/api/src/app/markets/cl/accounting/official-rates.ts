import { OfficialRateFeed, OfficialRateFormatError } from '../../contracts';
import { arrayAt, calendarDay, jsonBody, objectAt, positiveRate, uniqueQuotes } from '../../kit/official-rates';

const CODE = 'CL-BCCH-OBSERVADO';
/** «Tipo de cambio nominal (dólar observado $CLP/USD)», daily. */
const SERIES = 'F073.TCO.PRE.Z.D';

/**
 * Chile's «dólar observado», from the Banco Central's statistics database (BDE, `SieteRestWS`),
 * which needs a token anybody may register for. The series dates each figure by the day it applies
 * to, published the banking day before, and states a day nobody traded as «ND» or «NaN».
 */
export const officialRateFeed: OfficialRateFeed = {
  code: CODE,
  country: 'CL',
  publication: 'Dólar observado (Base de Datos Estadísticos)',
  currencies: ['USD'],
  effectiveFrom: 'publication-day',
  publishedAfter: { timeZone: 'America/Santiago', time: '18:30' },
  datesAhead: 5,
  maxDailyChange: 0.08,
  credentialEnv: 'BCCH_BDE_TOKEN',
  formatEstablishedFrom: 'documentation',
  request: ({ from, to }, credential) => {
    const query = new URLSearchParams({ token: credential ?? '', function: 'GetSeries', timeseries: SERIES, firstdate: from, lastdate: to });
    return { url: `https://si3.bcentral.cl/SieteRestWS/SieteRestWS.ashx?${query.toString()}`, headers: { Accept: 'application/json' } };
  },
  parse: (body) => {
    const response = objectAt(CODE, jsonBody(CODE, body), 'the response');
    // Its own message for what it refused: a token it does not know, a series it does not have.
    if (response['Codigo'] !== 0) throw new OfficialRateFormatError(CODE, `the response is ${JSON.stringify(response['Codigo'])}: ${String(response['Descripcion']).slice(0, 120)}`);
    const series = objectAt(CODE, response['Series'], 'Series');
    if (series['seriesId'] !== SERIES) throw new OfficialRateFormatError(CODE, `the series is ${JSON.stringify(series['seriesId'])}`);
    return uniqueQuotes(
      CODE,
      arrayAt(CODE, series['Obs'], 'Series.Obs').flatMap((value, index) => {
        const observation = objectAt(CODE, value, `Obs[${index}]`);
        if (observation['statusCode'] === 'ND' || observation['value'] === 'NaN') return [];
        const [, day, month, year] = String(observation['indexDateString']).match(/^(\d{2})-(\d{2})-(\d{4})$/) ?? [];
        if (!year) throw new OfficialRateFormatError(CODE, `Obs[${index}] is dated ${JSON.stringify(observation['indexDateString'])}`);
        const publishedOn = calendarDay(CODE, Number(year), Number(month), Number(day), `Obs[${index}]`);
        return [{ currency: 'USD', publishedOn, rate: positiveRate(CODE, observation['value'], `Obs[${index}].value`) }];
      }),
    );
  },
};
