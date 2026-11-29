/**
 * The share of an asset that stayed in the books after the month that ended on `periodEnd`: the
 * product of what each partial disposal since left of it — `kept.share`, null when none (FINB-16).
 *
 * A month charged before part of the asset left was charged for all of it; only that share of it is
 * the asset's that stayed. What a fiscal year's yearly rate applies to — the accumulated depreciation
 * at the year's start — is then the asset's now less its year's months, each counted for its share.
 */
export function KEPT_SHARE_SQL(assetColumn: string, periodEndColumn: string): string {
  return `LEFT JOIN LATERAL (
              SELECT exp(SUM(ln(1 - e."fraction"))) AS share FROM "fixed_asset_events" e
               WHERE e."fixed_asset_id" = ${assetColumn} AND e."type" = 'PARTIAL_DISPOSAL' AND e."voided_at" IS NULL
                 AND e."date" > ${periodEndColumn}
            ) kept ON true`;
}
