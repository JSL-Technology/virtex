/**
 * What is running out, against the reorder level the tenant set, and what has run out. One definition
 * for the figure, the alert and the list they open: a different one in the list, and «3 agotados»
 * opened four rows, or none (auditoría V-34).
 *
 * An item with no reorder level counts only when it has actually run out: guessing a threshold
 * would fill the list with items nobody is worried about.
 */
export const LOW_STOCK_SQL = (alias: string): string => `(
  ${alias}."kind" = 'GOOD' AND ${alias}."status" = 'Active'
  AND ((${alias}."reorder_level" IS NOT NULL AND ${alias}."stock" <= ${alias}."reorder_level")
       OR (${alias}."reorder_level" IS NULL AND ${alias}."stock" <= 0)))`;

/** Run out, whatever its reorder level: always among the low ones. */
export const OUT_OF_STOCK_SQL = (alias: string): string => `(${LOW_STOCK_SQL(alias)} AND ${alias}."stock" <= 0)`;
