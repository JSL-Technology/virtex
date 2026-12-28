import { ValueTransformer } from 'typeorm';

/**
 * A product's scale PLU as it is kept: digits, without leading zeros (doc 15, V6).
 *
 * A scale prints the PLU padded to its layout's width — `00123` with five digits, `0123` with
 * four — and both are the item a person typed as `123`. Kept bare, one unique index sees them as
 * one value, and the till matches a label of any width.
 *
 * Returns null for blank; anything that is not 1–6 digits is returned as given, so the DTO and the
 * column CHECK refuse it rather than this silently changing it.
 */
export function normaliseScalePlu(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (!/^\d{1,6}$/.test(trimmed)) return trimmed;
  return trimmed.replace(/^0+(?=\d)/, '');
}

export const scalePluTransformer: ValueTransformer = {
  to: (value: string | null | undefined) => normaliseScalePlu(value),
  from: (value: string | null) => value,
};
