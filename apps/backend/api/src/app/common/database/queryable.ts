/**
 * Anything that runs a parameterised query: a data source, an entity manager inside a transaction, a
 * query runner. What a function that only reads or writes by SQL asks for, so it runs in any of them.
 */
export interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}
