import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `procurement:manage` is split by resource (ARQ-10).
 *
 * One word let whoever held it create requisitions, draft and send purchase orders, receive goods,
 * run RFQs, sign framework agreements and allocate landed costs. A warehouse clerk who only has to
 * receive what arrives could not be given that without also being given the rest. Each resource now
 * has its own permission; this rewrites every stored role that held the old word into exactly the
 * six that replace it, so nobody gains or loses anything on the day of the change. From then on an
 * administrator can grant them separately.
 *
 * The literals are written out rather than imported from the vocabulary: a migration records what
 * the change WAS, and must not move if the vocabulary is edited later. `PERMISSION_ALIASES` in
 * `@virtex/shared/types` carries the same mapping for sessions issued before the cutover.
 *
 * `roles.permissions` is a TypeORM `simple-array` (comma-separated text). Order is kept: each
 * replacement takes the position of the word it replaces, and duplicates collapse to their first
 * occurrence.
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

export class SplitProcurementManage1789970000000 implements MigrationInterface {
  name = 'SplitProcurementManage1789970000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `
      UPDATE "roles" r
         SET "permissions" = (
               SELECT string_agg(p, ',' ORDER BY first_pos)
                 FROM (
                   SELECT p, min(pos) AS first_pos
                     FROM (
                       SELECT x.p, (t.ord * 100 + x.sub) AS pos
                         FROM unnest(string_to_array(r."permissions", ',')) WITH ORDINALITY AS t(e, ord)
                         CROSS JOIN LATERAL unnest(
                                CASE WHEN t.e = $1 THEN $2::text[] ELSE ARRAY[t.e] END
                              ) WITH ORDINALITY AS x(p, sub)
                     ) expanded
                    GROUP BY p
                 ) deduped
             )
       WHERE $1 = ANY (string_to_array(coalesce(r."permissions", ''), ','))
      `,
      [RETIRED, REPLACEMENTS],
    );
  }

  /**
   * Back to the single word, for the code that only knows it.
   *
   * A role holding all six collapses back to `procurement:manage`: that is the inverse of `up`. A
   * role holding only some of them — granted separately after the cutover, which the old code
   * cannot express — loses them rather than being widened to all six. Rolling back must not hand a
   * receipts-only clerk the right to send purchase orders; failing closed is the price, and an
   * administrator restores what is wanted.
   */
  public async down(q: QueryRunner): Promise<void> {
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
