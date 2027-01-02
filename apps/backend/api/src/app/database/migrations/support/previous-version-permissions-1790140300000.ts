import { QueryRunner } from 'typeorm';

/**
 * The compact form `SplitProcurementManage1790140300000` kept for the previous version, and the
 * migration that retires it (`ProcurementManageRetired1790202800000`) puts back on the way down.
 *
 * A role holding all six purchasing permissions stored the word they were split from,
 * `procurement:manage`, the only one the previous version checks; a role holding some stored those.
 * The database kept that form whoever wrote the column (`virtex_roles_store_compact_permissions`).
 *
 * The literals are written out rather than imported from the vocabulary: a migration records what
 * the change WAS, and must not move if the vocabulary is edited later. The migration specs check
 * they equal the vocabulary's.
 */
export const RETIRED = 'procurement:manage';
export const REPLACEMENTS = [
  'requisitions:manage',
  'purchase_orders:manage',
  'goods_receipts:manage',
  'rfqs:manage',
  'purchase_agreements:manage',
  'landed_costs:manage',
] as const;

/**
 * Stores every role compact from now on, and the roles that hold all six — granted by hand, or
 * expanded since — take the word. `roles.permissions` is a TypeORM `simple-array` (comma-separated
 * text). Order is kept: the word takes the first position any of the six held, and duplicates
 * collapse to their first occurrence.
 */
export async function storeCompactPermissions(q: QueryRunner): Promise<void> {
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
  await q.query(
    `UPDATE "roles" SET "permissions" = "permissions" WHERE string_to_array(coalesce("permissions", ''), ',') @> $1::text[]`,
    [REPLACEMENTS],
  );
}

/** The trigger and its function; what the roles store stays as it is. */
export async function dropCompactPermissions(q: QueryRunner): Promise<void> {
  await q.query(
    `DROP TRIGGER IF EXISTS "tg_roles_store_compact_permissions" ON "roles"`,
  );
  await q.query(
    `DROP FUNCTION IF EXISTS virtex_roles_store_compact_permissions()`,
  );
}
