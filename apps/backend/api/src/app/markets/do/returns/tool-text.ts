import { withoutAccents } from '@virtex/shared/formats';

/**
 * The text fields of the DGII's sending tool, which takes unaccented letters, digits and spaces and
 * nothing else.
 */

/** A name as the tool takes it: any other character is a space, and what does not fit is cut. */
export function toolName(value: string, max: number): string {
  return withoutAccents(value).replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** An identifier as the tool takes it, or nothing when it does not fit: one that is cut names something else. */
export function toolCode(value: string, max: number): string {
  const code = withoutAccents(value).replace(/[^A-Za-z0-9]+/g, '');
  return code.length <= max ? code : '';
}
