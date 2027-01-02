import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * L-8b3a — a company that holds a fiscal identifier says whether it is a juridical or a natural
 * person, as its customers do since L-8b2.
 *
 * `organizations.taxpayer_kind` decides which scheme the identifier is checked against (a US EIN or
 * an SSN, a 12- or a 13-character Mexican RFC), which regimes the SAT lets the company declare, and
 * the issuer's `AdditionalAccountID` on every DIAN document. It accepted any string and could be
 * NULL beside an identifier: a subsidiary was created with none (`createSubsidiary` checked its
 * number against every scheme of the market at once), so was every company the verification probes
 * create, and the DIAN builder wrote `1` — a juridical person — for every issuer, whatever it was.
 * A signup always stated it; nothing else had to.
 *
 * After this migration, in `organizations` and in the signups waiting to become one
 * (`pending_registrations`):
 * - the kind is `company` or `individual` (`CK_organizations_taxpayer_kind`,
 *   `CK_pending_registrations_taxpayer_kind`);
 * - a row with an identifier states it (same constraints): the identifier cannot be checked, and a
 *   document cannot state its issuer, without it.
 *
 * Existing rows: a kind outside the two is refused, and so is an identifier without one, naming the
 * rows. A number does not say whose it is — Colombia issues NITs to both kinds — so nothing is
 * inferred; whoever knows the company states it (`UPDATE organizations SET taxpayer_kind = …`) and
 * runs the migration again.
 *
 * Deployment: one step, with the application that asks a subsidiary for its kind and the DIAN
 * builder that reads it. Recovery: `down` drops the two constraints; no row was rewritten.
 */
export class IssuersStateTheirKind1790203790000 implements MigrationInterface {
  name = 'IssuersStateTheirKind1790203790000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, country] of [
      ['organizations', 'country'],
      ['pending_registrations', 'country_code'],
    ] as const) {
      const refused: Array<{ row: string }> = await queryRunner.query(
        `SELECT '${table} ' || id::text || ' (' || COALESCE(${country}, '?') || ' ' || COALESCE(tax_id, '-') || ', ' || COALESCE(taxpayer_kind, 'no kind') || ')' AS row
           FROM ${table}
          WHERE (taxpayer_kind IS NOT NULL AND taxpayer_kind NOT IN ('company', 'individual'))
             OR (tax_id IS NOT NULL AND taxpayer_kind IS NULL)
          ORDER BY 1`,
      );
      if (refused.length > 0) {
        throw new Error(
          `IssuersStateTheirKind: ${refused.length} row(s) of ${table} hold a fiscal identifier without saying whether ` +
            `the taxpayer is a company or a natural person, or say it with a word the product does not declare. ` +
            `A number does not tell; state it (taxpayer_kind = 'company' or 'individual') and run the migration again: ` +
            refused.map((entry) => entry.row).join('; '),
        );
      }
      await queryRunner.query(
        `ALTER TABLE ${table} ADD CONSTRAINT "CK_${table}_taxpayer_kind" CHECK (
           (taxpayer_kind IS NULL OR taxpayer_kind IN ('company', 'individual'))
           AND (tax_id IS NULL OR taxpayer_kind IS NOT NULL))`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['pending_registrations', 'organizations'] as const) {
      await queryRunner.query(
        `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS "CK_${table}_taxpayer_kind"`,
      );
    }
  }
}
