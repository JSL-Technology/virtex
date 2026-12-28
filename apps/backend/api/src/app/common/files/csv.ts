import { isDecimalText } from '@virtex/shared/formats';

/**
 * CSV/formula injection: a leading formula character is neutralised with an apostrophe. A plain
 * number (`-500`, `-12.75`) is data, not a formula, and is left as it is.
 */
export function defuse(text: string): string {
  if (isDecimalText(text)) return text;
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** One line of a CSV: every cell defused, and quoted when it holds the delimiter, a quote or a line break. */
export function csvLine(cells: readonly string[], delimiter: string): string {
  return cells
    .map((cell) => {
      const text = defuse(cell);
      return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    })
    .join(delimiter);
}
