/**
 * What one unit of a product cost in a document that moved stock, as the stock ledger recorded it,
 * in the books' currency. Null when the document moved none.
 *
 * For a document that does not keep the cost itself: a till ticket is a sealed record of what the
 * customer was charged, and whoever may read it need not see what the goods cost.
 *
 * Every argument is SQL of the caller's statement.
 */
export function documentUnitCostSql(document: { organizationId: string; sourceType: string; sourceId: string; productId: string }): string {
  return `(SELECT SUM(ABS(COALESCE(sm."value", sm."quantity" * sm."cost"))) / NULLIF(SUM(ABS(sm."quantity")), 0)
             FROM "stock_movements" sm
            WHERE sm."organization_id" = ${document.organizationId}
              AND sm."source_type" = ${document.sourceType}
              AND sm."source_id" = ${document.sourceId}
              AND sm."product_id" = ${document.productId})`;
}
