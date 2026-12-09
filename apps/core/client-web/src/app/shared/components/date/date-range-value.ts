/** The value of a range: two calendar dates (or months), either of which may be missing. */
export interface DateRangeValue {
  from: string | null;
  to: string | null;
}

/**
 * Both ends, in order — what a statement needs before it can run — or `null` for half a range or
 * an inverted one. The field is already telling the reader which: the page only has to keep what
 * it had instead of asking the server for a period that does not exist.
 */
export function completeRange(range: DateRangeValue): { from: string; to: string } | null {
  const { from, to } = range;
  return from && to && from <= to ? { from, to } : null;
}

/**
 * The range as a list filters by it — either end may be open — or `null` when it is inverted,
 * which matches nothing: a reload would only show an empty list that reads as «no data».
 */
export function orderedRange(range: DateRangeValue): DateRangeValue | null {
  const { from, to } = range;
  return from && to && from > to ? null : { from: from || null, to: to || null };
}
