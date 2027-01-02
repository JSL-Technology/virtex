import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8b3c — what a Chilean company tells the SII about itself is stored once, where it declares it.
 *
 * The DTE's emisor was assembled from three places that nothing kept in agreement:
 * - `Acteco` from `fiscal_regime_settings.activity_code`, a free 16-character text on the
 *   e-invoicing screen, while the company had answered its economic activity code at registration
 *   (`organizations.fiscal_profile.codigoActividadEconomica`, six digits by the market's rule);
 * - `CmnaOrigen` from `fiscal_regime_settings.origin_comuna`, while `DirOrigen` came from the
 *   company's own address, so the street and the comuna of one address had two owners;
 * - `GiroEmis` from `organizations.industry`, which is not the giro at all (it is the product's
 *   question about which screens to show), written empty when unset, while the giro the company
 *   declared sat unread in `organizations.fiscal_profile.giro`.
 *
 * After this migration:
 * - the activity code is the fiscal profile's only: `activity_code` is dropped;
 * - the comuna of origin is the locality line of the company's address, which is what a Chilean
 *   address names (`markets/cl/profile.ts`): `origin_comuna` is dropped;
 * - `origin_city`, the optional `CiudadOrigen`, is the one Chilean field left on the settings, and
 *   it takes what the SII's schema takes (`CiudadType`, 20 characters).
 *
 * Existing rows of a Chilean company:
 * - an activity code on the settings that is six digits is copied to a fiscal profile that has none;
 *   a profile that answers one keeps its own, which is the one the market's rule checked;
 * - a comuna on the settings becomes the locality line of the company's address, and what that line
 *   held, the city, moves to `origin_city` when the settings state none; a city line that is neither
 *   the comuna nor the city of origin the settings state stops the migration, naming how many, since
 *   keeping one would lose the other;
 * - a city of origin longer than 20 characters stops the migration, naming how many: it cannot be
 *   shortened without stating another city, and nothing here decides which.
 *
 * Deployment: one step, with the application that reads the emisor from the company.
 * Recovery: `down` restores both columns, filled from the fiscal profile and the company's address,
 * and widens `origin_city` again. The company's address keeps its comuna; its former city line is in
 * `origin_city` where the settings had none.
 */
export class SiiIssuerStatesItsDataOnce1790203900000 implements MigrationInterface {
  name = 'SiiIssuerStatesItsDataOnce1790203900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE organizations o
          SET fiscal_profile = COALESCE(o.fiscal_profile, '{}'::jsonb)
                               || jsonb_build_object('codigoActividadEconomica', btrim(s.activity_code))
         FROM fiscal_regime_settings s
        WHERE s.organization_id = o.id AND s.country_code = 'CL' AND o.country = 'CL'
          AND btrim(s.activity_code) ~ '^\\d{6}$'
          AND NULLIF(btrim(o.fiscal_profile ->> 'codigoActividadEconomica'), '') IS NULL`,
    );

    // A city line that is neither the comuna nor the city of origin the settings state would be
    // overwritten by the comuna and lost: the company says which it is, not this migration.
    const [{ ambiguous }] = await queryRunner.query(
      `SELECT count(*)::int AS ambiguous
         FROM fiscal_regime_settings s JOIN organizations o ON o.id = s.organization_id
        WHERE s.country_code = 'CL' AND o.country = 'CL'
          AND NULLIF(btrim(s.origin_comuna), '') IS NOT NULL
          AND NULLIF(btrim(s.origin_city), '') IS NOT NULL
          AND NULLIF(btrim(o.city), '') IS NOT NULL
          AND btrim(o.city) NOT IN (btrim(s.origin_comuna), btrim(s.origin_city))`,
    );
    if (ambiguous > 0) {
      throw new Error(
        `SiiIssuerStatesItsDataOnce: ${ambiguous} empresa(s) chilena(s) tienen en su dirección una ciudad que no es ni la comuna ` +
          'ni la ciudad de origen de su configuración del SII. La comuna ocupará esa línea; decide qué ciudad queda antes de migrar.',
      );
    }

    // The city the locality line held moves to the settings' city of origin, where none is stated,
    // before the comuna takes its place.
    await queryRunner.query(
      `UPDATE fiscal_regime_settings s
          SET origin_city = btrim(o.city)
         FROM organizations o
        WHERE s.organization_id = o.id AND s.country_code = 'CL' AND o.country = 'CL'
          AND NULLIF(btrim(s.origin_comuna), '') IS NOT NULL
          AND NULLIF(btrim(s.origin_city), '') IS NULL
          AND NULLIF(btrim(o.city), '') IS NOT NULL
          AND btrim(o.city) <> btrim(s.origin_comuna)`,
    );
    await queryRunner.query(
      `UPDATE organizations o
          SET city = btrim(s.origin_comuna)
         FROM fiscal_regime_settings s
        WHERE s.organization_id = o.id AND s.country_code = 'CL' AND o.country = 'CL'
          AND NULLIF(btrim(s.origin_comuna), '') IS NOT NULL`,
    );

    const [{ too_long }] = await queryRunner.query(
      `SELECT count(*)::int AS too_long FROM fiscal_regime_settings WHERE char_length(origin_city) > 20`,
    );
    if (too_long > 0) {
      throw new Error(
        `SiiIssuerStatesItsDataOnce: ${too_long} configuración(es) del SII declaran una ciudad de origen de más de 20 caracteres, ` +
          'que el esquema del SII no admite (CiudadType). Corrígelas antes de migrar; la migración no elige otra ciudad.',
      );
    }
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings ALTER COLUMN origin_city TYPE character varying(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings DROP COLUMN activity_code`,
    );
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings DROP COLUMN origin_comuna`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings ADD COLUMN origin_comuna character varying(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings ADD COLUMN activity_code character varying(16)`,
    );
    await queryRunner.query(
      `ALTER TABLE fiscal_regime_settings ALTER COLUMN origin_city TYPE character varying(64)`,
    );
    await queryRunner.query(
      `UPDATE fiscal_regime_settings s
          SET activity_code = o.fiscal_profile ->> 'codigoActividadEconomica',
              origin_comuna = NULLIF(btrim(o.city), '')
         FROM organizations o
        WHERE s.organization_id = o.id AND s.country_code = 'CL' AND o.country = 'CL'`,
    );
  }
}
