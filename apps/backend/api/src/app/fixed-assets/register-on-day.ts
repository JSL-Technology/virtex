/**
 * The register on a day (audit 2026-11-07, FINB-16): where an asset was, and what it stood at, as
 * the register's own documents say — its events by their dates, its months by their ends.
 */

/**
 * Where an asset was on a day, read from its transfers, as SQL over `alias` — the `fixed_asset`
 * row — and the bound parameter `day`.
 *
 * A transfer is a document of the register with its day; the asset's `branch_id` says only where it
 * is now. On a day, the latest transfer that stands by then took it where it went — a branch, or
 * out of every branch —; before its first transfer, it was where that one took it from; with none,
 * it has always been where it is. Transfers of one day read in the order they were recorded, which
 * is the order the register lets them be recorded in (each after the latest event).
 */
export function branchOnDaySql(alias: string, day: string): string {
  const transfers = `FROM "fixed_asset_events" t
     WHERE t."organization_id" = ${alias}."organization_id" AND t."fixed_asset_id" = ${alias}."id"
       AND t."type" = 'TRANSFER' AND t."voided_at" IS NULL`;
  return `(CASE
    WHEN EXISTS (SELECT 1 ${transfers} AND t."date" <= ${day})
      THEN (SELECT t."to_branch_id" ${transfers} AND t."date" <= ${day} ORDER BY t."date" DESC, t."created_at" DESC LIMIT 1)
    WHEN EXISTS (SELECT 1 ${transfers} AND t."date" > ${day})
      THEN (SELECT t."from_branch_id" ${transfers} AND t."date" > ${day} ORDER BY t."date" ASC, t."created_at" ASC LIMIT 1)
    ELSE ${alias}."branch_id"
  END)`;
}

/**
 * What each of the assets `$3` of the company `$1` stood at on the day `$2`, and where: one row per
 * asset — `id`, `cost`, `accumulated`, `impairment`, `branch_id`.
 *
 * Its cost now, less what events after the day moved it by — an addition, a revaluation, a part
 * leaving (IAS 16.35(b), 16.67) —; its depreciation, the opening it came with and the months ended
 * by then, plus what parts were charged for their last days, less what revaluations eliminated and
 * parts took; its impairment, what impairments wrote off by then net of reversals and of what
 * revaluations eliminated and parts took. The same reading the tax report makes of the accounting
 * book at a period's end, and the reconciliation of the register on any day — on the register's
 * dates, where the reconciliation reads the ledger's.
 */
export const REGISTER_ON_DAY_SQL = `
  SELECT a."id",
         a."cost" - COALESCE(later.cost_moved, 0) AS cost,
         a."opening_accumulated_depreciation" + COALESCE(charged.amount, 0) + COALESCE(events.charged_on_leaving, 0) - COALESCE(events.eliminated, 0) AS accumulated,
         COALESCE(events.impairment, 0) AS impairment,
         ${branchOnDaySql('a', '$2::date')} AS branch_id
    FROM "fixed_asset" a
    LEFT JOIN LATERAL (
      SELECT SUM(CASE e."type" WHEN 'ADDITION' THEN e."amount" ELSE e."cost_change" END) AS cost_moved
        FROM "fixed_asset_events" e
       WHERE e."organization_id" = a."organization_id" AND e."fixed_asset_id" = a."id" AND e."voided_at" IS NULL
         AND e."type" IN ('ADDITION', 'REVALUATION', 'PARTIAL_DISPOSAL') AND e."date" > $2::date
    ) later ON true
    LEFT JOIN LATERAL (
      SELECT SUM(d."amount") AS amount
        FROM "fixed_asset_depreciations" d
       WHERE d."organization_id" = a."organization_id" AND d."fixed_asset_id" = a."id" AND d."period_end" <= $2::date
    ) charged ON true
    LEFT JOIN LATERAL (
      SELECT SUM(e."depreciation_charged") AS charged_on_leaving,
             SUM(CASE WHEN e."type" IN ('REVALUATION', 'PARTIAL_DISPOSAL') THEN e."accumulated_eliminated" ELSE 0 END) AS eliminated,
             SUM(CASE e."type" WHEN 'IMPAIRMENT' THEN e."amount" WHEN 'IMPAIRMENT_REVERSAL' THEN -e."amount"
                               WHEN 'REVALUATION' THEN -e."impairment_eliminated" WHEN 'PARTIAL_DISPOSAL' THEN -e."impairment_eliminated" ELSE 0 END) AS impairment
        FROM "fixed_asset_events" e
       WHERE e."organization_id" = a."organization_id" AND e."fixed_asset_id" = a."id" AND e."voided_at" IS NULL AND e."date" <= $2::date
    ) events ON true
   WHERE a."organization_id" = $1 AND a."id" = ANY($3::uuid[])`;
