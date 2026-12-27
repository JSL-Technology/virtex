import { isOneOf } from '../enums/is-one-of';

/**
 * The types a browser shows without running anything of the file: the raster images an `<img>` or a
 * tab draws, and PDF, which the browser renders in a viewer of its own, apart from the page.
 *
 * SVG is not among them — it is a document that can carry script — and neither is HTML, XML or
 * anything else a browser renders as a page of the origin that served it. The API serves a stored
 * file as an attachment unless its type is here, and the client opens in a tab only these.
 */
export const INERT_FILE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'application/pdf'] as const;

/** `type` without its parameters, when a browser shows it without running it; `null` otherwise. */
export function inertType(type: string | null | undefined): string | null {
  const essence = (type ?? '').split(';')[0].trim().toLowerCase();
  return isOneOf(INERT_FILE_TYPES, essence) ? essence : null;
}
