/** A number of a text: how it was written and what it is worth. */
export interface WrittenNumber {
  readonly written: string;
  readonly value: number;
}

/**
 * The numbers written in a text, in either custom: `1.500,25` and `1,500.25` are both 1500.25.
 *
 * The last separator is the decimal one unless exactly three digits follow it: `1.500` is fifteen
 * hundred, whoever writes it.
 */
export function writtenNumbers(text: string): WrittenNumber[] {
  return (text.match(/\d[\d.,]*\d|\d/g) ?? []).map((written) => {
    const last = Math.max(written.lastIndexOf('.'), written.lastIndexOf(','));
    const decimals = last < 0 ? '' : written.slice(last + 1);
    const whole = decimals.length === 3 || last < 0 ? written : written.slice(0, last);
    const digits = whole.replace(/[.,]/g, '');
    return { written, value: Number(whole === written ? digits : `${digits || 0}.${decimals}`) };
  });
}
