/**
 * `"column" IN ('A', 'B')`, for the check of a column whose values are a list the code declares.
 *
 * The list is written once, in the code; the constraint is made from it, so the two cannot name
 * different values without the schema check saying so.
 */
export function oneOf(column: string, values: readonly string[]): string {
  return `"${column}" IN (${values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ')})`;
}
