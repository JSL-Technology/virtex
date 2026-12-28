import { fromCents, toCents } from '@virtex/shared/money';

/**
 * The notes and coins a till counts its drawer in, per currency (doc 15, V5).
 *
 * A cash-up by denomination is how a drawer is really counted: the cashier says how many of each
 * note and coin there are, the till adds them up, and the count is kept with the shift. It answers
 * «where did the difference come from?» after the fact (a 500 counted as a 50), and it is what the
 * next cashier receives as the float.
 *
 * The lists are the notes and coins each central bank has in circulation for everyday use, largest
 * first. They change seldom (a new note, a coin withdrawn); a change here is a change for every
 * company in that currency, so it goes with the bank's announcement. A currency with no list (or one
 * too unstable to keep, as a hyperinflation's) is counted by its total only: the till offers no
 * breakdown and the server requires none.
 *
 * Amounts are in the currency's major unit, as every amount in the API.
 */
export type CashDenominationForm = 'NOTE' | 'COIN';

export interface CashDenomination {
  /** The face value, in the currency's major unit (0.25 is a quarter). */
  value: number;
  form: CashDenominationForm;
}

const notes = (...values: number[]): CashDenomination[] => values.map((value) => ({ value, form: 'NOTE' as const }));
const coins = (...values: number[]): CashDenomination[] => values.map((value) => ({ value, form: 'COIN' as const }));

/** US dollar, also the currency of Ecuador, El Salvador and (with the balboa) Panama. */
const USD = [...notes(100, 50, 20, 10, 5, 2, 1), ...coins(1, 0.5, 0.25, 0.1, 0.05, 0.01)];

const CATALOGUE: Readonly<Record<string, readonly CashDenomination[]>> = {
  // Banco Central de la República Dominicana.
  DOP: [...notes(2000, 1000, 500, 200, 100, 50, 20), ...coins(25, 10, 5, 1)],
  USD,
  // Panama: US notes circulate; the balboa is minted as coins at par.
  PAB: [...notes(100, 50, 20, 10, 5, 1), ...coins(1, 0.5, 0.25, 0.1, 0.05, 0.01)],
  // Banco de México.
  MXN: [...notes(1000, 500, 200, 100, 50, 20), ...coins(20, 10, 5, 2, 1, 0.5)],
  // Banco de la República (Colombia).
  COP: [...notes(100000, 50000, 20000, 10000, 5000, 2000), ...coins(1000, 500, 200, 100, 50)],
  // Banco Central de Reserva del Perú.
  PEN: [...notes(200, 100, 50, 20, 10), ...coins(5, 2, 1, 0.5, 0.2, 0.1)],
  // Banco Central de la República Argentina.
  ARS: [...notes(20000, 10000, 2000, 1000, 500, 200, 100), ...coins(10, 5, 2, 1)],
  // Banco Central do Brasil.
  BRL: [...notes(200, 100, 50, 20, 10, 5, 2), ...coins(1, 0.5, 0.25, 0.1, 0.05)],
  // Banco Central de Chile.
  CLP: [...notes(20000, 10000, 5000, 2000, 1000), ...coins(500, 100, 50, 10)],
  // Banco Central de Bolivia.
  BOB: [...notes(200, 100, 50, 20, 10), ...coins(5, 2, 1, 0.5, 0.2, 0.1)],
  // Banco Central de Costa Rica.
  CRC: [...notes(20000, 10000, 5000, 2000, 1000), ...coins(500, 100, 50, 25, 10, 5)],
  // Banco de Guatemala: the one-quetzal note and coin both circulate.
  GTQ: [...notes(200, 100, 50, 20, 10, 5, 1), ...coins(1, 0.5, 0.25, 0.1, 0.05, 0.01)],
  // Banco Central de Honduras.
  HNL: [...notes(500, 200, 100, 50, 20, 10, 5, 2, 1), ...coins(0.5, 0.2, 0.1)],
  // Banco Central de Nicaragua.
  NIO: [...notes(1000, 500, 200, 100, 50, 20, 10), ...coins(10, 5, 1, 0.5, 0.25, 0.1)],
  // Banco Central del Paraguay.
  PYG: [...notes(100000, 50000, 20000, 10000, 5000, 2000), ...coins(1000, 500, 100, 50)],
  // Banco Central del Uruguay.
  UYU: [...notes(2000, 1000, 500, 200, 100, 50, 20), ...coins(50, 10, 5, 2, 1)],
  // Euro: European Central Bank (the 500 note is no longer issued but stays legal tender).
  EUR: [...notes(500, 200, 100, 50, 20, 10, 5), ...coins(2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01)],
};

/** The currency's notes and coins, largest first; empty when it is counted by its total only. */
export function cashDenominationsOf(currencyCode: string | null | undefined): readonly CashDenomination[] {
  return (currencyCode && CATALOGUE[currencyCode.toUpperCase()]) || [];
}

/** One line of a count: how many of a note or coin. */
export interface CashCountLine {
  value: number;
  form: CashDenominationForm;
  quantity: number;
}

/** Why a count was refused: what the server answers and the till shows. */
export type CashCountProblem =
  | { reason: 'unknown_denomination'; value: number; form: CashDenominationForm }
  | { reason: 'repeated_denomination'; value: number; form: CashDenominationForm }
  | { reason: 'invalid_quantity'; value: number; form: CashDenominationForm };

/** The most of one note or coin a drawer can hold: past it, a typo, not a count. */
export const MAX_DENOMINATION_QUANTITY = 1_000_000;

/**
 * Add up a count in the currency's denominations, exactly: in minor units, so 3 × 0.10 is 0.30 and
 * not 0.30000000000000004. Lines of 0 are dropped; the result lists the rest largest first.
 */
export function tallyCashCount(
  currencyCode: string,
  lines: readonly CashCountLine[],
): { lines: CashCountLine[]; total: number } | { problem: CashCountProblem } {
  const catalogue = cashDenominationsOf(currencyCode);
  const seen = new Set<string>();
  const kept: CashCountLine[] = [];
  let cents = 0;
  for (const line of lines) {
    const key = `${line.form}:${line.value}`;
    const known = catalogue.find((d) => d.form === line.form && d.value === Number(line.value));
    if (!known) return { problem: { reason: 'unknown_denomination', value: line.value, form: line.form } };
    if (seen.has(key)) return { problem: { reason: 'repeated_denomination', value: line.value, form: line.form } };
    seen.add(key);
    const quantity = Number(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_DENOMINATION_QUANTITY) {
      return { problem: { reason: 'invalid_quantity', value: line.value, form: line.form } };
    }
    if (quantity === 0) continue;
    cents += toCents(known.value) * quantity;
    kept.push({ value: known.value, form: known.form, quantity });
  }
  const order = (line: CashCountLine) => catalogue.findIndex((d) => d.form === line.form && d.value === line.value);
  kept.sort((a, b) => order(a) - order(b));
  return { lines: kept, total: fromCents(cents) };
}
