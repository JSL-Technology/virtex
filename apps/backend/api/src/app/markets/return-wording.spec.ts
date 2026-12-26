import en from '../i18n/messages/en.json';
import es from '../i18n/messages/es.json';
import pt from '../i18n/messages/pt.json';
import { allMarkets } from './registry';

/**
 * Everything a filing puts on its card has words in the three languages (QA-23).
 *
 * The 608 offered «[[returns.do.option.tipo_anulacion.01]]»: its option declared ten values and the
 * catalogue had only the option's own name. The screen composes each value's key from the option's
 * (`<labelKey>.<value in lower case>`), so a missing one is only seen by whoever opens the list.
 */
describe('the words of a market’s filings', () => {
  const catalogues = { es, en, pt } as Record<string, Record<string, string>>;
  const filings = allMarkets().flatMap((market) => market.returns.filings.map((filing) => ({ market: market.code, filing })));

  const missing = (keys: readonly string[]): string[] =>
    Object.entries(catalogues).flatMap(([language, catalogue]) => keys.filter((key) => !catalogue[key]?.trim()).map((key) => `${language}: ${key}`));

  it('has filings to check', () => {
    expect(filings.length).toBeGreaterThan(10);
  });

  it('names each filing and each option', () => {
    expect(missing(filings.flatMap(({ filing }) => [filing.labelKey, ...(filing.options ?? []).map((option) => option.labelKey)]))).toEqual([]);
  });

  it('names each value of a choice', () => {
    const values = filings.flatMap(({ filing }) =>
      (filing.options ?? []).flatMap((option) => (option.values ?? []).map((value) => `${option.labelKey}.${value.toLowerCase()}`)),
    );
    expect(missing(values)).toEqual([]);
  });
});
