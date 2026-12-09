import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Pictures are kept as storage keys, and linked when they are read.
 *
 * A person's photo, the company's logo and a product's first photo were stored as the URL the
 * storage driver returned at upload — and that URL did not last:
 *
 *  - on S3 it was a presigned URL, dead fifteen minutes after the upload, so every one of them was
 *    a broken image from then on;
 *  - with the local driver it was `/uploads/<key>`, relative to whichever page showed it, and only
 *    the API's static server answered it — which is gone (PLT-STO-04).
 *
 * Now the row holds the object's key (`users.avatar_storage_key`, `organizations.logo_storage_key`,
 * and for products the `product_images` row it already had), and every response turns the key into
 * a signed link of its own (`StorageLinks`). This migration converts what was stored:
 *
 *  - an avatar URL that is one of ours becomes its key, and `avatarUrl` keeps only an address an
 *    identity provider gave (the photo of a Google account), which is not ours to sign;
 *  - a logo URL that is one of ours becomes its key — only a key under the company's own prefix,
 *    so no row can be made to show another company's object — and `logo_url` is dropped: nothing
 *    but the upload ever wrote it;
 *  - `products.image_url` is cleared where it is the URL of a photo the product already has in
 *    `product_images`: that copy is what expired, and the photo itself is linked on read. The
 *    address someone typed in, or a barcode database gave, stays.
 *
 * "One of ours" means the exact shapes the drivers produced: `/uploads/<key>` (the local driver's
 * default base) or an `amazonaws.com` URL carrying a presigned signature, where the key is a
 * generated name (`<milliseconds>-<hex>`). Guessing at anything else would attach the wrong object
 * to a row, so nothing else is converted. What could not be converted but had one of those two
 * shapes — an object stored before keys were generated names — could only ever show as a broken
 * image (a presigned URL lasts minutes, and nothing serves `/uploads/` any more): it is cleared,
 * and the rows are named in the migration log, by id only — a presigned URL carries the access
 * key's id — so an operator can re-upload those pictures from the bucket if they still matter.
 *
 * Each key is also tied to its owner by a CHECK: a person's photo under `avatars/` (or
 * `avatars/<their id>/`, where new ones go), a company's logo under `logos/<its id>/`.
 */

/** The name a driver generated: milliseconds, a dash, random hex, an optional extension. */
const GENERATED_NAME = String.raw`[0-9]{10,16}-[0-9a-f]{16,64}(?:\.[A-Za-z0-9]{1,10})?`;
/** The local driver's URL, `/uploads/<key>`; `prefix` is a regex for the key's first segments. */
const localUrl = (prefix: string): string => String.raw`^/uploads/(${prefix}/${GENERATED_NAME})$`;
/** An S3 presigned URL, virtual-hosted or path style, for a key under `prefix`. */
const presignedUrl = (prefix: string): string =>
  String.raw`^https://[^/?#]+\.amazonaws\.com/(?:[^/?#]+/)?(${prefix}/${GENERATED_NAME})\?[^#]*X-Amz-Signature=`;
/** A URL only a storage driver of ours produced, whatever it names — and dead either way now. */
const DRIVER_URL = `(%COL% LIKE '/uploads/%' OR (%COL% ~ '^https://[^/?#]+\\.amazonaws\\.com/' AND %COL% ~ 'X-Amz-Signature='))`;
const isDriverUrl = (column: string): string => DRIVER_URL.split('%COL%').join(column);

/** Said in the migration log: which rows lost a picture that was already unusable. */
function reportUnconverted(what: string, ids: string[]): void {
  if (ids.length === 0) return;
  console.warn(
    `[migration] ${ids.length} ${what} could not be converted to a storage key and ${ids.length === 1 ? 'was' : 'were'} ` +
      `cleared; the stored URL was already unusable. Ids: ${ids.join(', ')}`,
  );
}

export class StoredPicturesByKey1789930000000 implements MigrationInterface {
  name = 'StoredPicturesByKey1789930000000';

  public async up(q: QueryRunner): Promise<void> {
    // ---- People ----
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_storage_key" character varying(512)`);
    await q.query(
      `UPDATE "users"
          SET "avatar_storage_key" = COALESCE(substring("avatarUrl" from $1), substring("avatarUrl" from $2)),
              "avatarUrl" = NULL
        WHERE "avatar_storage_key" IS NULL AND ("avatarUrl" ~ $1 OR "avatarUrl" ~ $2)`,
      [localUrl('avatars'), presignedUrl('avatars')],
    );
    const deadAvatars: Array<{ id: string }> = await q.query(
      `WITH cleared AS (
         UPDATE "users" SET "avatarUrl" = NULL
          WHERE "avatar_storage_key" IS NULL AND ${isDriverUrl('"avatarUrl"')}
          RETURNING "id"
       ) SELECT "id" FROM cleared ORDER BY "id"`,
    );
    reportUnconverted('uploaded avatar(s) of users', deadAvatars.map((row) => row.id));
    await q.query(`ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "CHK_users_avatar_storage_key"`);
    await q.query(
      `ALTER TABLE "users" ADD CONSTRAINT "CHK_users_avatar_storage_key"
         CHECK ("avatar_storage_key" IS NULL OR "avatar_storage_key" ~ ('^avatars/(' || "id"::text || '/)?[^/]+$'))`,
    );

    // ---- Companies ----
    await q.query(`ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "logo_storage_key" character varying(512)`);
    const hasLogoUrl = await q.hasColumn('organizations', 'logo_url');
    if (hasLogoUrl) {
      // The prefix is the row's own id, so a URL naming another company's folder converts to nothing.
      await q.query(
        `UPDATE "organizations"
            SET "logo_storage_key" = COALESCE(
                  substring("logo_url" from replace($1, '{id}', "id"::text)),
                  substring("logo_url" from replace($2, '{id}', "id"::text)))
          WHERE "logo_storage_key" IS NULL
            AND ("logo_url" ~ replace($1, '{id}', "id"::text) OR "logo_url" ~ replace($2, '{id}', "id"::text))`,
        [localUrl('logos/{id}'), presignedUrl('logos/{id}')],
      );
      // Nothing but the upload ever wrote `logo_url`, so whatever did not convert is a URL of ours
      // that no longer works — or one naming another company's folder, which is not this one's logo.
      const deadLogos: Array<{ id: string }> = await q.query(
        `SELECT "id" FROM "organizations" WHERE "logo_url" IS NOT NULL AND "logo_storage_key" IS NULL ORDER BY "id"`,
      );
      reportUnconverted('company logo(s)', deadLogos.map((row) => row.id));
      await q.query(`ALTER TABLE "organizations" DROP COLUMN "logo_url"`);
    }
    await q.query(`ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "CHK_organizations_logo_storage_key"`);
    await q.query(
      `ALTER TABLE "organizations" ADD CONSTRAINT "CHK_organizations_logo_storage_key"
         CHECK ("logo_storage_key" IS NULL OR "logo_storage_key" ~ ('^logos/' || "id"::text || '/[^/]+$'))`,
    );

    // ---- Products ----
    // Only the copy of a photo the product HAS: the same key, in this product's own images.
    await q.query(
      `UPDATE "products" p
          SET "image_url" = NULL
         FROM "product_images" i
        WHERE i."product_id" = p."id"
          AND i."organization_id" = p."organization_id"
          AND p."image_url" IS NOT NULL
          AND (p."image_url" = '/uploads/' || i."storage_key"
               OR (p."image_url" ~ '^https://[^/?#]+\\.amazonaws\\.com/'
                   AND p."image_url" ~ 'X-Amz-Signature='
                   AND strpos(p."image_url", '/' || i."storage_key" || '?') > 0))`,
    );
    // A driver's URL with no photo of the product behind it any more (the image was deleted).
    const deadProductUrls: Array<{ id: string }> = await q.query(
      `WITH cleared AS (
         UPDATE "products" SET "image_url" = NULL WHERE ${isDriverUrl('"image_url"')} RETURNING "id"
       ) SELECT "id" FROM cleared ORDER BY "id"`,
    );
    reportUnconverted('product picture address(es)', deadProductUrls.map((row) => row.id));
  }

  /**
   * Back to URLs, in the local driver's form: an S3 presigned URL cannot be made in SQL, and a
   * product's copied URL is not restored — the code this returns to wrote it only at creation.
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "CHK_organizations_logo_storage_key"`);
    await q.query(`ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "logo_url" character varying`);
    await q.query(
      `UPDATE "organizations" SET "logo_url" = '/uploads/' || "logo_storage_key" WHERE "logo_storage_key" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "organizations" DROP COLUMN IF EXISTS "logo_storage_key"`);

    await q.query(`ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "CHK_users_avatar_storage_key"`);
    await q.query(
      `UPDATE "users" SET "avatarUrl" = '/uploads/' || "avatar_storage_key" WHERE "avatar_storage_key" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "avatar_storage_key"`);
  }
}
