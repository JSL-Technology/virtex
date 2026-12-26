import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  dropCompactPermissions,
  REPLACEMENTS,
  RETIRED,
  storeCompactPermissions,
} from './support/previous-version-permissions-1790140300000';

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
 * permissions`), and the application read the word as the six (the role entity, every reader of
 * the column and the matcher, through the vocabulary's aliases). So:
 *
 *  - Nobody gains or loses anything on the day of the change, and nothing is rewritten: a role with
 *    `procurement:manage` keeps it and now means the six.
 *  - The previous version — which checks only the word, and which going back to is how a bad release
 *    is undone — still grants a full buyer what it granted. A role given only some of the six is
 *    refused there, never widened: a receipts-only clerk is not handed the right to send purchase
 *    orders by a rollback. Failing closed is the price, and the old roles screen refuses to save a
 *    role holding a permission it does not know (`@IsIn`) rather than drop it.
 *
 * Stored compact until ProcurementManageRetired1790202800000, which writes every role as the six and
 * retires the trigger: the previous version was never published. The trigger and the word live in
 * `support/previous-version-permissions-1790140300000.ts`, which that migration's down uses too.
 *
 * `roles.permissions` is a TypeORM `simple-array` (comma-separated text). Order is kept: the word
 * takes the first position any of the six held, and duplicates collapse to their first occurrence.
 */
export class SplitProcurementManage1790140300000 implements MigrationInterface {
  name = 'SplitProcurementManage1790140300000';

  public async up(q: QueryRunner): Promise<void> {
    await storeCompactPermissions(q);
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
    await dropCompactPermissions(q);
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
