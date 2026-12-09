import { randomBytes } from 'crypto';
import * as path from 'path';

/**
 * How objects are named, for every driver.
 *
 * A key is `<subPath>/<milliseconds>-<random hex>[.<ext>]`: grouped by tenant and domain so that a
 * lifecycle rule or a bucket policy can address a prefix, and unguessable from anything a person
 * can see. The two strategies used to carry their own copy of the sanitiser (the audit's "duplicated
 * `sanitizeSubPath`"); a difference between them would have been a difference in what a stored key
 * can contain depending on the driver.
 */

/** Characters a key segment may hold. */
const SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * A whole key as this module makes it: segments, then the generated name.
 *
 * The extension is matched in either case because keys written before this module copied the
 * uploader's extension as it came (`.JPG`); new keys are lower-cased (`keyExtension`). The random
 * part was 64 bits then and is 128 now.
 */
const OBJECT_KEY = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\/\d{10,16}-[0-9a-f]{16,64}(\.[A-Za-z0-9]{1,10})?$/;

/**
 * The grouping part of a key: segments of letters, digits, `_` and `-`, joined by `/`.
 *
 * Empty segments are dropped, so the result can neither start with `/` (an absolute path on disk)
 * nor contain `..` (dots are not admitted at all). Nothing left means `misc`.
 */
export function sanitizeSubPath(subPath: string | null | undefined): string {
  const segments = (subPath ?? '')
    .split('/')
    .map((segment) => segment.replace(/[^A-Za-z0-9_-]/g, ''))
    .filter((segment) => SEGMENT.test(segment));
  return segments.length > 0 ? segments.join('/') : 'misc';
}

/** The extension a key carries: a short alphanumeric one, lower-cased, or none at all. */
export function keyExtension(fileName: string | null | undefined): string {
  const extension = path.extname(fileName ?? '');
  return /^\.[A-Za-z0-9]{1,10}$/.test(extension) ? extension.toLowerCase() : '';
}

/** A fresh key for an object under `subPath`: 128 random bits, so it is guessable by nobody. */
export function newObjectKey(subPath: string, fileName: string, now: number = Date.now()): string {
  return `${sanitizeSubPath(subPath)}/${now}-${randomBytes(16).toString('hex')}${keyExtension(fileName)}`;
}

/**
 * Whether `key` has the shape of a key this module made.
 *
 * Keys reach storage from database rows and, through a signed link, from a URL. A key that could not
 * have been made here is refused before any driver sees it.
 */
export function isObjectKey(key: string): boolean {
  return key.length <= 512 && OBJECT_KEY.test(key);
}
