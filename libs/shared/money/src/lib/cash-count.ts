import { CashCountLine, CashCountProblem, cashDenominationsOf, MAX_DENOMINATION_QUANTITY } from '@virtex/shared/types';
import { fromCents, toCents } from './money';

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
