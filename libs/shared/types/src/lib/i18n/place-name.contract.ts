/** Where something happened, as a record keeps it: the city as the source names it, the country by its ISO code. */
export interface Place {
  city: string | null;
  country: string | null;
}

/** The only thing `Intl.DisplayNames` accepts as a region here: it throws at anything else. */
// formats-allow: what `Intl.DisplayNames` takes and names, which is more than ISO lists: `XK`, Kosovo.
const ISO_CODE = /^[a-z]{2}$/i;

/**
 * Countries by their ISO code, named in `locale`. What is not a code is returned as it is.
 *
 * The names come from the platform (CLDR), which already has them in every language and already knows
 * which country changed its own; where it has none —a trimmed ICU— the code itself is honest.
 */
export function regionNames(locale: string): (code: string) => string {
  const DisplayNames = (Intl as { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
  if (!DisplayNames) return (code) => code;
  try {
    const names = new DisplayNames([locale], { type: 'region' });
    return (code) => (ISO_CODE.test(code) ? names.of(code.toUpperCase()) ?? code : code);
  } catch {
    return (code) => code;
  }
}

/** «Madrid, España»; whichever of the two is known; nothing when neither is. */
export function placeName(place: Partial<Place>, countryName: (code: string) => string): string {
  return [place.city, place.country && countryName(place.country)].filter(Boolean).join(', ');
}

/** Whether a value IS a place, judged by its shape alone, as `isLocalizedName` judges a name. */
export function isPlace(value: unknown): value is Place {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { city, country, ...rest } = value as Record<string, unknown>;
  const known = (part: unknown) => part === null || typeof part === 'string';
  return known(city) && known(country) && Object.keys(rest).length === 0;
}
