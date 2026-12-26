import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `procurement:manage` is split by resource (ARQ-10).
 *
 * One word let whoever held it create requisitions, draft and send purchase orders, receive goods,
 * run RFQs, sign framework agreements and allocate landed costs. A warehouse clerk who only has to
 * receive what arrives could not be given that without also being given the rest. Each resource now
 * has its own permission, and an administrator can grant them separately.
 *
 * ## Stored compact, read expanded
 *
 * A role that holds all six stores the old word, and nothing else of the six; a role that holds some
 * stores those. The database keeps that form whoever writes the column (`virtex_roles_store_compact_
 * permissions`), and the application reads the word as the six (`readStoredPermissions`, the role
 * entity's transformer, `PERMISSION_ALIASES`). So:
 *
 *  - Nobody gains or loses anything on the day of the change, and nothing is rewritten: a role with
 *    `procurement:manage` keeps it and now means the six.
 *  - The previous version — which checks only the word, and which going back to is how a bad release
 *    is undone — still grants a full buyer what it granted. A role given only some of the six is
 *    refused there, never widened: a receipts-only clerk is not handed the right to send purchase
 *    orders by a rollback. Failing closed is the price, and the old roles screen refuses to save a
 *    role holding a permission it does not know (`@IsIn`) rather than drop it.
 *
 * The literals are written out rather than imported from the vocabulary: a migration records what
 * the change WAS, and must not move if the vocabulary is edited later. The spec checks they equal
 * `PERMISSION_ALIASES`.
 *
 * `roles.permissions` is a TypeORM `simple-array` (comma-separated text). Order is kept: the word
 * takes the first position any of the six held, and duplicates collapse to their first occurrence.
 */
const RETIRED = 'procurement:manage';
const REPLACEMENTS = [
  'requisitions:manage',
  'purchase_orders:manage',
  'goods_receipts:manage',
  'rfqs:manage',
  'purchase_agreements:manage',
  'landed_costs:manage',
] as const;

export class SplitProcurementManage1790140300000 implements MigrationInterface {
  name = 'SplitProcurementManage1790140300000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE FUNCTION virtex_roles_store_compact_permissions() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        retired CONSTANT text := '${RETIRED}';
        six CONSTANT text[] := ARRAY[${REPLACEMENTS.map((p) => `'${p}'`).join(', ')}];
        held text[];
      BEGIN
        IF NEW."permissions" IS NULL OR NEW."permissions" = '' THEN RETURN NEW; END IF;
        held := string_to_array(NEW."permissions", ',');
        -- The word, or all six: the word, where the first of them stood, and none of the six.
        IF retired = ANY (held) OR held @> six THEN
          NEW."permissions" := (
            SELECT string_agg(p, ',' ORDER BY first_pos)
              FROM (SELECT CASE WHEN t.e = ANY (six) THEN retired ELSE t.e END AS p, min(t.ord) AS first_pos
                      FROM unnest(held) WITH ORDINALITY AS t(e, ord)
                     GROUP BY 1) compact);
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(`
      CREATE TRIGGER "tg_roles_store_compact_permissions" BEFORE INSERT OR UPDATE OF "permissions" ON "roles"
        FOR EACH ROW EXECUTE FUNCTION virtex_roles_store_compact_permissions()`);
    // A role that already holds all six — granted by hand before this ran — takes the stored form.
    await q.query(`UPDATE "roles" SET "permissions" = "permissions" WHERE string_to_array(coalesce("permissions", ''), ',') @> $1::text[]`, [
      REPLACEMENTS,
    ]);
  }

  /**
   * Back to the single word, for the code that only knows it.
   *
   * A full buyer already stores `procurement:manage`; a role that somehow holds all six (written with
   * the trigger disabled) collapses to it. A role holding only some of them — granted separately after
   * the cutover, which the old code cannot express — loses them rather than being widened to all six.
   * Rolling back must not hand a receipts-only clerk the right to send purchase orders; failing
   * closed is the price, and an administrator restores what is wanted.
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS "tg_roles_store_compact_permissions" ON "roles"`);
    await q.query(`DROP FUNCTION IF EXISTS virtex_roles_store_compact_permissions()`);
    await q.query(
      `
      UPDATE "roles" r
         SET "permissions" = (
               SELECT coalesce(string_agg(e, ',' ORDER BY ord), '')
                 FROM (
                   SELECT t.e, t.ord
                     FROM unnest(string_to_array(r."permissions", ',')) WITH ORDINALITY AS t(e, ord)
                    WHERE NOT (t.e = ANY ($2::text[]))
                   UNION ALL
                   SELECT $1, min(t.ord)
                     FROM unnest(string_to_array(r."permissions", ',')) WITH ORDINALITY AS t(e, ord)
                    WHERE t.e = ANY ($2::text[])
                   HAVING count(DISTINCT t.e) = cardinality($2::text[])
                 ) kept
             )
       WHERE string_to_array(coalesce(r."permissions", ''), ',') && $2::text[]
      `,
      [RETIRED, REPLACEMENTS],
    );
  }
}
