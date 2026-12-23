/**
 * The numbers an authority lists although their check digit is wrong, by market.
 *
 * An authority issues some numbers that do not follow its own arithmetic. The check digit is
 * consulted everywhere — a form, a return, a till, an XML — by code that cannot stop to ask a
 * database, so the few exceptions of the registry in force are kept here, in memory: `taxpayer-registry`
 * puts them when the process starts and every time a version takes force, in every replica. Nobody
 * writes this list by hand, and until a registry is in force it is empty and arithmetic decides alone.
 *
 * It holds identity numbers of people, so it never leaves the server.
 */
const listed = new Map<string, ReadonlySet<string>>();

/** Replace a market's exceptions, all at once: a reader sees the old list or the new one. */
export function setListedDespiteCheckDigit(market: string, numbers: Iterable<string>): void {
  const next = new Set(numbers);
  if (next.size > 0) listed.set(market, next);
  else listed.delete(market);
}

/** Whether the authority lists this number, in its canonical digits, with a check digit that is wrong. */
export function isListedDespiteCheckDigit(market: string, digits: string): boolean {
  return listed.get(market)?.has(digits) ?? false;
}

export function listedDespiteCheckDigitCount(market: string): number {
  return listed.get(market)?.size ?? 0;
}
