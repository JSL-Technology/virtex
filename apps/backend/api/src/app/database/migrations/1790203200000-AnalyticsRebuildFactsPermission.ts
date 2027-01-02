import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One maintenance operation on the analytical cube, one route and one permission on each tier (L-15).
 *
 * `POST analytical-reporting/refresh-view` and `POST analytical-reporting/synchronize-view` both ran
 * `rebuildFacts()`, «kept for whoever already calls them». Nobody did. Each asked for its own pair of
 * permissions, named after `analytical_report_data`, a view that no longer exists, and only the second
 * asked for a step-up: the same operation was reachable through the first without one. The route is
 * now `rebuild-facts`, with the controls of both, and these words name it:
 *
 *   - `analytics:manage_views`, `system:manage_views` → `analytics:rebuild_facts`
 *   - `platform:analytics:rebuild_view`, `platform:analytics:refresh_view` → `platform:analytics:rebuild_facts`
 *
 * Every role that stores an old word stores the new one where the first of them stood; a word already
 * held keeps its first place, and a blank between two commas is not a permission. A session keeps the
 * permissions it was built with until the user cache expires (AUTH_CACHE_TTL): until then an old word
 * grants nothing, since the vocabulary no longer knows it, and the route asks for the new one. That is
 * a refusal, never a grant.
 *
 * Down writes each new word back as both of the old ones, which reach together what the new one
 * reaches. A role that held only one of an old pair comes back with both: the two routes did the same.
 */
export class AnalyticsRebuildFactsPermission1790203200000 implements MigrationInterface {
  name = 'AnalyticsRebuildFactsPermission1790203200000';

  public async up(q: QueryRunner): Promise<void> {
    await rewrite(q, {
      'analytics:manage_views': ['analytics:rebuild_facts'],
      'system:manage_views': ['analytics:rebuild_facts'],
      'platform:analytics:rebuild_view': ['platform:analytics:rebuild_facts'],
      'platform:analytics:refresh_view': ['platform:analytics:rebuild_facts'],
    });
  }

  public async down(q: QueryRunner): Promise<void> {
    await rewrite(q, {
      'analytics:rebuild_facts': ['analytics:manage_views', 'system:manage_views'],
      'platform:analytics:rebuild_facts': ['platform:analytics:rebuild_view', 'platform:analytics:refresh_view'],
    });
  }
}

/** Each stored word in `words` becomes its replacements, in its place; every other word stays where it is. */
async function rewrite(q: QueryRunner, words: Record<string, string[]>): Promise<void> {
  await q.query(
    `
    UPDATE "roles" r
       SET "permissions" = (
             SELECT string_agg(held.p, ',' ORDER BY held.pos)
               FROM (SELECT x.p, min(x.pos) AS pos
                       FROM (SELECT coalesce(s.p, t.e) AS p, t.ord * 100 + coalesce(s.sub, 0) AS pos
                               FROM unnest(string_to_array(r."permissions", ',')) WITH ORDINALITY AS t(e, ord)
                               LEFT JOIN LATERAL jsonb_array_elements_text($1::jsonb -> t.e) WITH ORDINALITY AS s(p, sub) ON true
                              WHERE t.e <> '') x
                      GROUP BY x.p) held
           )
     WHERE string_to_array(r."permissions", ',') && $2::text[]
    `,
    [JSON.stringify(words), Object.keys(words)],
  );
}
