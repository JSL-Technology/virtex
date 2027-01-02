import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F-47 — a range carries what its market's authority issues with it, and nothing else.
 *
 * The SII delivers every range of folios with its authorisation (the CAF file), and the DIAN every
 * numbering resolution with its technical key: a Chilean range without its CAF, or a Colombian one
 * without its key, draws numbers no document can be issued with — the number is spent when the
 * build fails. And a secret on a range of a market whose authority issues none is material nobody
 * reads. The application refuses both at registration now (`FiscalRangeService.register`, with the
 * kind taken from the market's `einvoicing.rangeSecret`); these constraints make the database hold
 * the same rule, so no row written another way can break it.
 *
 * - `CK_fiscal_document_ranges_secret_of_market`: the kind is the one the range's market issues —
 *   the CAF in Chile, the technical key in Colombia, none elsewhere. It states the markets'
 *   `rangeSecret` in SQL; `range-secret-of-market.migration.spec.ts` checks it against every market
 *   in the registry, so a market that changes what its authority issues fails there until a
 *   migration says so here.
 * - `CK_fiscal_document_ranges_secret_sealed`: a kind always has its ciphertext and a ciphertext its
 *   kind, and a vault key is named only for a ciphertext.
 *
 * Existing rows: a range that breaks either rule stops the migration, naming how many. A missing CAF
 * or key cannot be supplied here — only the authority's file is one — and a secret on another
 * market's range is not this migration's to discard: whoever holds the data decides.
 *
 * Deployment: one step, with the application that derives the kind from the market.
 * Recovery: `down` drops both constraints; no row is changed in either direction.
 */
export class RangeSecretIsItsMarkets1790204000000 implements MigrationInterface {
  name = 'RangeSecretIsItsMarkets1790204000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ unissued, unsealed }] = await queryRunner.query(
      `SELECT count(*) FILTER (WHERE "secret_kind" IS DISTINCT FROM ${MARKET_KIND})::int AS unissued,
              count(*) FILTER (WHERE NOT (${SEALED}))::int AS unsealed
         FROM "fiscal_document_ranges"`,
    );
    if (unissued > 0) {
      throw new Error(
        `RangeSecretIsItsMarkets: ${unissued} rango(s) no llevan lo que su autoridad emite con ellos (el CAF del SII en Chile, ` +
          'la clave técnica de la DIAN en Colombia, nada en los demás mercados). Carga el archivo de la autoridad, o retira el ' +
          'material que su mercado no emite, antes de migrar.',
      );
    }
    if (unsealed > 0) {
      throw new Error(
        `RangeSecretIsItsMarkets: ${unsealed} rango(s) tienen un tipo de material sin su cifrado, o un cifrado sin su tipo. ` +
          'Vuelve a registrar el rango con el archivo de la autoridad antes de migrar.',
      );
    }

    await queryRunner.query(
      `ALTER TABLE "fiscal_document_ranges"
         ADD CONSTRAINT "CK_fiscal_document_ranges_secret_of_market" CHECK ("secret_kind" IS NOT DISTINCT FROM ${MARKET_KIND}),
         ADD CONSTRAINT "CK_fiscal_document_ranges_secret_sealed" CHECK (${SEALED})`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fiscal_document_ranges"
         DROP CONSTRAINT "CK_fiscal_document_ranges_secret_sealed",
         DROP CONSTRAINT "CK_fiscal_document_ranges_secret_of_market"`,
    );
  }
}

/** What each market's authority issues with a range (`markets/<cc>/einvoicing.ts`, `rangeSecret`). */
const MARKET_KIND = `CASE "country_code" WHEN 'CL' THEN 'AUTHORISED_FOLIOS' WHEN 'CO' THEN 'TECHNICAL_KEY' END`;

const SEALED = `("secret_kind" IS NULL) = ("encrypted_secret" IS NULL) AND ("encrypted_secret" IS NOT NULL OR "encryption_key_id" IS NULL)`;
