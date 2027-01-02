import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F-62 — each setting of `fiscal_regime_settings` holds a value only in the settings of a market
 * whose regime asks for it.
 *
 * The markets declare what their regime asks of the company (`MarketEInvoicing.settingsFields`),
 * but only the SII's resolution was held to its market: every other setting was stored for any
 * company that sent it, and a value no regime reads is one no screen shows and nobody corrects.
 * Brazil's NF-e stopped reading `numeric_code` when it began to draw the code for each document
 * (F-53a), and the codes already stored stayed behind it.
 *
 * `CHK_fiscal_regime_settings_market_fields` is the markets' declarations of this day, as
 * `marketFieldsCheck` builds them (`einvoicing/entities/fiscal-settings-by-market.ts`). The country
 * part of `CHK_fiscal_regime_settings_issuer_resolution` moves into it: that constraint keeps the
 * pairing and the range.
 *
 * Existing rows:
 * - a `numeric_code` outside Ecuador is cleared: it is the value F-53a retired, and nothing reads it;
 * - any other setting outside the markets that declare it stops the migration, naming the rows and
 *   the columns: it is a value someone entered, and whether it belongs elsewhere is theirs to say.
 *
 * Deployment: a single step, with the application that refuses the same settings by name.
 * Recovery: `down` drops the new constraint and restores the resolution's former one; the cleared
 * Brazilian codes are not restored, because no version of the application after F-53a reads them.
 */
export class FiscalSettingsBelongToTheirMarket1790204400000 implements MigrationInterface {
  name = 'FiscalSettingsBelongToTheirMarket1790204400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "fiscal_regime_settings" SET "numeric_code" = NULL
        WHERE "numeric_code" IS NOT NULL AND "country_code" <> 'EC'`,
    );
    const misplaced: Array<{ id: string; country: string; columns: string }> =
      await queryRunner.query(
        `SELECT id::text AS id, country_code AS country, concat_ws(', ', ${DECLARED.map(
          ([column, countries]) =>
            `CASE WHEN ${absent(column)} OR "country_code" IN (${countries}) THEN NULL ELSE '${column}' END`,
        ).join(', ')}) AS columns
         FROM "fiscal_regime_settings"
        WHERE NOT (${MARKET_FIELDS})
        ORDER BY id`,
      );
    if (misplaced.length > 0) {
      throw new Error(
        `FiscalSettingsBelongToTheirMarket: ${misplaced.length} settings row(s) hold a setting their market's regime does not ask for; ` +
          `clear it, or move the company to the market it belongs to, then run this again: ` +
          misplaced
            .map((row) => `${row.id} (${row.country}: ${row.columns})`)
            .join('; '),
      );
    }
    await queryRunner.query(
      `ALTER TABLE "fiscal_regime_settings"
         DROP CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution",
         ADD CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution" CHECK (${ISSUER_RESOLUTION}),
         ADD CONSTRAINT "CHK_fiscal_regime_settings_market_fields" CHECK (${MARKET_FIELDS})`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fiscal_regime_settings"
         DROP CONSTRAINT "CHK_fiscal_regime_settings_market_fields",
         DROP CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution",
         ADD CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution" CHECK (${PREVIOUS_ISSUER_RESOLUTION})`,
    );
  }
}

/** Each column, and the markets that declared it on this day. */
const DECLARED: ReadonlyArray<readonly [column: string, countries: string]> = [
  ['establishment', `'EC'`],
  ['emission_point', `'EC'`],
  ['numeric_code', `'EC'`],
  ['state_code', `'BR'`],
  ['municipality_code', `'BR'`],
  ['resolution_number', `'CO'`],
  ['origin_city', `'CL'`],
  ['issuer_resolution_number', `'CL'`],
  ['issuer_resolution_date', `'CL'`],
  ['inbound_authentication', `'DO'`],
];

function absent(column: string): string {
  return column === 'inbound_authentication'
    ? `NOT "${column}"`
    : `"${column}" IS NULL`;
}

/** The entity's `@Check` builds the same from the markets (`marketFieldsCheck`). */
const MARKET_FIELDS = DECLARED.map(
  ([column, countries]) =>
    `(${absent(column)} OR "country_code" IN (${countries}))`,
).join(' AND ');

const ISSUER_RESOLUTION =
  `("issuer_resolution_number" IS NULL) = ("issuer_resolution_date" IS NULL) AND ` +
  `("issuer_resolution_number" IS NULL OR "issuer_resolution_number" BETWEEN 0 AND 999999)`;

/** As `SiiIssuerResolution1790204100000` installed it. */
const PREVIOUS_ISSUER_RESOLUTION =
  `("issuer_resolution_number" IS NULL) = ("issuer_resolution_date" IS NULL) AND ` +
  `("issuer_resolution_number" IS NULL OR ("country_code" = 'CL' AND "issuer_resolution_number" BETWEEN 0 AND 999999))`;
