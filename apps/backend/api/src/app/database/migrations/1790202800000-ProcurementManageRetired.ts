import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  dropCompactPermissions,
  REPLACEMENTS,
  RETIRED,
  storeCompactPermissions,
} from './support/previous-version-permissions-1790140300000';

/**
 * A role stores the permissions it holds, and nothing else (contraction of SplitProcurementManage1790140300000).
 *
 * The split kept `procurement:manage` stored for a role holding all six purchasing permissions, the
 * word the previous version checks, and the application read it back as the six. That version was
 * never published. Every role that stores the word now stores the six, where the word stood, and
 * the trigger that kept them compact goes. The vocabulary no longer knows the word: a role, a session
 * or a key holding it is granted nothing by it.
 *
 * Down stores them compact again, and the roles holding all six take the word, as before.
 */
export class ProcurementManageRetired1790202800000 implements MigrationInterface {
  name = 'ProcurementManageRetired1790202800000';

  public async up(q: QueryRunner): Promise<void> {
    await dropCompactPermissions(q);
    // The word becomes the six in its place; a permission already held keeps its first place; a
    // blank between two commas is not a permission.
    await q.query(
      `
      UPDATE "roles" r
         SET "permissions" = (
               SELECT string_agg(held.p, ',' ORDER BY held.pos)
                 FROM (SELECT x.p, min(x.pos) AS pos
                         FROM (SELECT coalesce(s.p, t.e) AS p, t.ord * 100 + coalesce(s.sub, 0) AS pos
                                 FROM unnest(string_to_array(r."permissions", ',')) WITH ORDINALITY AS t(e, ord)
                                 LEFT JOIN LATERAL unnest(CASE WHEN t.e = $1 THEN $2::text[] END) WITH ORDINALITY AS s(p, sub) ON true
                                WHERE t.e <> '') x
                        GROUP BY x.p) held
             )
       WHERE $1 = ANY (string_to_array(r."permissions", ','))
      `,
      [RETIRED, REPLACEMENTS],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await storeCompactPermissions(q);
  }
}
