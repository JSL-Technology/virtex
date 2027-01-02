import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A company's books language is one fact, stated when the company is created, and fixed (L-9d).
 *
 * `organizations.books_language` was a nullable `varchar(5)`, documented as «fixed at provisioning
 * from the country». Provisioning wrote it AFTER the company existed (`provisionBooksLanguage`, an
 * UPDATE), so a module that seeds its masters on the same event read it before it was there. Each
 * reader decided alone what no language meant:
 *
 *   - `organizationBooksLanguage` and `LedgerNarrativeService`: the product's default, Spanish;
 *   - `provisionedBooksLanguage` and the filings' dataset: the country's;
 *   - `booksLanguageName`, for the assistant: Spanish;
 *   - `buildLocaleContext`, and the client after it: the language of whoever was reading;
 *   - the tenant seeds (`seedLanguage`): the letters before a dash, else Spanish.
 *
 * A company in the United States was Spanish to the first, English to the second and whatever its
 * reader spoke to the third. And the column took any five characters (`'EN'`, `'es-DO'`, `'fr'`),
 * which some readers lowered and cut, and others compared as they came.
 *
 * Now:
 *
 *   - the column is NOT NULL, with no default: whoever creates a company states it — its market's
 *     unless another is chosen (`OrganizationsService.create`, `marketBooksLanguage`);
 *   - it is one of the languages the product writes (`CHK_organizations_books_language`);
 *   - it does not change once the company exists (`trg_organizations_books_language_fixed`): its
 *     masters are named, its entries narrated and its filings written in it, and a reader may keep
 *     it for as long as it runs.
 *
 * ## The data
 *
 * A stored value is reduced to its language (`' EN-us '` → `en`), and a company with none takes its
 * market's, which provisioning would have given it. The migration then STOPS, changing nothing (it
 * runs in a transaction of its own), on a company whose language the product does not write, or
 * whose market this migration has no language for: either needs a person's decision, not a default.
 *
 * The markets' languages and the product's are written here as they were when this was written,
 * not read from the live packages: what this migration does must not change when a market does.
 *
 * ## Recovery
 *
 * `down` drops the trigger and the check, and lets the column be null again. The values stay: each
 * is the language the company's books were kept in.
 */

/** The books language of each market, as its package declared it when this was written. */
const MARKET_LANGUAGES: ReadonlyArray<
  readonly [country: string, language: string]
> = [
  ['AR', 'es'],
  ['BO', 'es'],
  ['BR', 'pt'],
  ['CL', 'es'],
  ['CO', 'es'],
  ['CR', 'es'],
  ['DO', 'es'],
  ['EC', 'es'],
  ['GT', 'es'],
  ['HN', 'es'],
  ['MX', 'es'],
  ['NI', 'es'],
  ['PA', 'es'],
  ['PE', 'es'],
  ['PY', 'es'],
  ['SV', 'es'],
  ['US', 'en'],
  ['UY', 'es'],
  ['VE', 'es'],
];

/** The languages the product writes (`SUPPORTED_LANGUAGES`), when this was written. */
const LANGUAGES = ['es', 'en', 'pt'] as const;

export class BooksLanguageIsOneFact1790203750000 implements MigrationInterface {
  name = 'BooksLanguageIsOneFact1790203750000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const language = `NULLIF(lower(substring(btrim("books_language") FROM '^[A-Za-z]*')), '')`;
    await queryRunner.query(
      `UPDATE "organizations" SET "books_language" = ${language}
        WHERE "books_language" IS DISTINCT FROM ${language}`,
    );
    const unwritten: Array<{ id: string; books_language: string }> =
      await queryRunner.query(
        `SELECT id, "books_language" FROM "organizations"
          WHERE "books_language" IS NOT NULL AND "books_language" <> ALL($1::text[])
          ORDER BY id`,
        [LANGUAGES],
      );
    if (unwritten.length > 0) {
      throw new Error(
        `BooksLanguageIsOneFact: ${unwritten.length} company(ies) keep their books in a language the product ` +
          `does not write (${LANGUAGES.join(', ')}); set it, then run this again: ` +
          unwritten
            .map((row) => `${row.id} («${row.books_language}»)`)
            .join(', '),
      );
    }

    await queryRunner.query(
      `UPDATE "organizations" o SET "books_language" = m.language
         FROM unnest($1::text[], $2::text[]) AS m(country, language)
        WHERE o."books_language" IS NULL AND o."country" = m.country`,
      [
        MARKET_LANGUAGES.map(([country]) => country),
        MARKET_LANGUAGES.map(([, books]) => books),
      ],
    );
    const unplaced: Array<{ id: string; country: string }> =
      await queryRunner.query(
        `SELECT id, country FROM "organizations" WHERE "books_language" IS NULL ORDER BY country, id`,
      );
    if (unplaced.length > 0) {
      throw new Error(
        `BooksLanguageIsOneFact: ${unplaced.length} company(ies) state no books language and are in a market ` +
          `this migration has no language for; set it, then run this again: ` +
          unplaced.map((row) => `${row.id} (${row.country})`).join(', '),
      );
    }

    await queryRunner.query(
      `ALTER TABLE "organizations" ALTER COLUMN "books_language" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" ADD CONSTRAINT "CHK_organizations_books_language"
         CHECK ("books_language" IN (${LANGUAGES.map((code) => `'${code}'`).join(', ')}))`,
    );
    await queryRunner.query(`
      CREATE FUNCTION public.virtex_organizations_books_language_fixed() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
      AS $$
      BEGIN
        RAISE EXCEPTION 'organizations.books_language: the books of % are kept in «%», and stay so (not «%»)',
            OLD."id", OLD."books_language", NEW."books_language"
          USING ERRCODE = 'check_violation', TABLE = 'organizations', COLUMN = 'books_language',
                CONSTRAINT = 'trg_organizations_books_language_fixed';
      END
      $$`);
    await queryRunner.query(
      `CREATE TRIGGER "trg_organizations_books_language_fixed" BEFORE UPDATE OF "books_language" ON "organizations"
         FOR EACH ROW WHEN (OLD."books_language" IS DISTINCT FROM NEW."books_language")
         EXECUTE FUNCTION public.virtex_organizations_books_language_fixed()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "trg_organizations_books_language_fixed" ON "organizations"`,
    );
    await queryRunner.query(
      `DROP FUNCTION public.virtex_organizations_books_language_fixed()`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" DROP CONSTRAINT "CHK_organizations_books_language"`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" ALTER COLUMN "books_language" DROP NOT NULL`,
    );
  }
}
