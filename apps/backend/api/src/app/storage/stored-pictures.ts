/**
 * How a response object says "I show a stored picture": the key the row keeps, what to show when
 * there is no stored one, and where the link goes.
 *
 * Storage links every picture in a response (`StoredPictureLinksInterceptor`), but it is
 * infrastructure and knows no domain: it cannot look for `UserResponseDto` or a company's logo.
 * So the DTOs say it themselves, under this symbol, and any module's DTO can (ARQ-07). A symbol and
 * not a property name, so it is never serialised and cannot clash with a field.
 */
export const STORED_PICTURES = Symbol.for('virtex.storage.storedPictures');

/** One picture a response object shows. */
export interface StoredPictureSlot {
  /** The storage key the row keeps, or nothing when no picture was uploaded. */
  readonly storageKey: string | null | undefined;
  /** What to show without a stored picture: a photo an identity provider gave, or nothing. */
  readonly fallback: string | null | undefined;
  /** Receives the address to show: a fresh link, the fallback, or null. */
  show(url: string | null): void;
}

/** A response object that shows stored pictures. */
export interface ShowsStoredPictures {
  /**
   * Its own pictures, and those of the objects it carries whose pictures it shows (a person's
   * companies): the walk below looks only at the top of a body.
   */
  [STORED_PICTURES](): readonly StoredPictureSlot[];
}

function showsStoredPictures(value: unknown): value is ShowsStoredPictures {
  return value !== null && typeof value === 'object' && typeof (value as Partial<ShowsStoredPictures>)[STORED_PICTURES] === 'function';
}

/**
 * Every picture in a response body: the body itself, its top-level values, and the items of its
 * top-level arrays — the shapes the API answers with (`{ user }`, `{ data: [...] }`, a DTO, a list).
 * Each slot once, however many places carry it.
 */
export function storedPicturesIn(body: unknown): StoredPictureSlot[] {
  if (body === null || typeof body !== 'object') return [];
  const owners = new Set<ShowsStoredPictures>();
  const consider = (value: unknown) => {
    if (showsStoredPictures(value)) owners.add(value);
    else if (Array.isArray(value)) for (const item of value) if (showsStoredPictures(item)) owners.add(item);
  };
  if (showsStoredPictures(body)) owners.add(body);
  else for (const value of Array.isArray(body) ? body : Object.values(body as Record<string, unknown>)) consider(value);
  return [...owners].flatMap((owner) => owner[STORED_PICTURES]());
}
