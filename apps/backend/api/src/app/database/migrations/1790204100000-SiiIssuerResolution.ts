import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F-48 — the resolution by which the SII authorised the company to issue DTE, as the company holds
 * it: `FchResol` and `NroResol` of every envío's carátula (`EnvioDTE_v10.xsd`).
 *
 * The SII gives them to the company when it authorises it, and they are published among its data in
 * the environment it works in (the certification environment has its own); the company states them
 * once. Nothing else in the product knows them, and an envío without them is one the schema refuses.
 *
 * `CHK_fiscal_regime_settings_issuer_resolution` keeps them one fact: both or neither, a number of up
 * to six digits as `NroResolType` takes, and only on the settings of the Chilean regime, the one
 * market whose authority issues such a resolution.
 *
 * Existing rows: none has them, so the constraint holds and nothing is written.
 *
 * Deployment: one step, with the application that reads them. Recovery: `down` drops the constraint
 * and the two columns — the values are the SII's and are entered again from its site.
 */
export class SiiIssuerResolution1790204100000 implements MigrationInterface {
  name = 'SiiIssuerResolution1790204100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fiscal_regime_settings"
         ADD COLUMN "issuer_resolution_number" integer,
         ADD COLUMN "issuer_resolution_date" date,
         ADD CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution" CHECK (${ISSUER_RESOLUTION})`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fiscal_regime_settings"
         DROP CONSTRAINT "CHK_fiscal_regime_settings_issuer_resolution",
         DROP COLUMN "issuer_resolution_date",
         DROP COLUMN "issuer_resolution_number"`,
    );
  }
}

/** The entity's `@Check` says the same (`fiscal-regime-settings.entity.ts`); the drift check compares them. */
const ISSUER_RESOLUTION =
  `("issuer_resolution_number" IS NULL) = ("issuer_resolution_date" IS NULL) AND ` +
  `("issuer_resolution_number" IS NULL OR ("country_code" = 'CL' AND "issuer_resolution_number" BETWEEN 0 AND 999999))`;
