/**
 * Which documents count in a sales figure, and with what sign.
 *
 * An issued invoice or debit note adds, a credit note subtracts, and a draft or a delivery free of
 * charge is not a sale. The subtle one is the void document. An invoice annulled or rejected left
 * the sales and leaves the figure. An invoice credited in full is void too, but it is still the
 * sale it was, corrected by its note (`CancellationMode.CREDIT_NOTE`): leaving it out while its
 * note subtracts takes the sale away twice, so a 1,000 sale returned the same day read as −1,000.
 *
 * One rule, as SQL, for every figure that adds up sales: the home page, the business indicators and
 * the profitability reports each wrote their own.
 *
 * @param alias the alias of `invoices` in the caller's query.
 */
export function countsAsSaleSql(alias: string): string {
  return `(${alias}."consideration" = 'ONEROUS'
    AND ${alias}."status" <> 'Draft'
    AND (${alias}."status" <> 'Void' OR ${alias}."cancellation_mode" = 'CREDIT_NOTE'))`;
}

/** −1 for a credit note, which reverses the sale it corrects; 1 for everything else that counts. */
export function saleSignSql(alias: string): string {
  return `(CASE WHEN ${alias}."type" = 'CREDIT_NOTE' THEN -1 ELSE 1 END)`;
}
