import type { DataSource } from 'typeorm';

/** How many rows are read per round; the next round starts after the last one. */
const BATCH = 200;
const BEFORE_ALL = '00000000-0000-0000-0000-000000000000';

export interface ResealOutcome {
  /** Rows written again with the key in force. */
  resealed: number;
  /** Rows left as they were, because no key opens them or the database refused the new value. */
  failed: number;
}

export interface SealedRows {
  readonly table: string;
  /** The columns sealed together: they are read, opened and written at once. */
  readonly columns: readonly string[];
  /** The company whose rows they are; null for what belongs to people and not to a company. */
  readonly company: { readonly column: string; readonly id: string } | null;
  /** Leaves out in the database what needs nothing, when the row says with which key it is sealed. */
  readonly except?: { readonly column: string; readonly is: string };
}

/**
 * Goes through the rows that hold something sealed and writes them again with another key.
 *
 * `reseal` gets the sealed values of a row and says what to write in it, or null when there is
 * nothing to do. The `UPDATE` only lands if the row still holds what was read: what somebody
 * replaced in between is already sealed with the new key, and is never overwritten with the old
 * value. A row that fails is counted, told to `onFailure` and left as it is, and the rest go on.
 */
export async function resealRows(
  dataSource: DataSource,
  { table, columns, company, except }: SealedRows,
  reseal: (values: string[]) => Promise<Record<string, string | null> | null>,
  onFailure: (id: string, error: unknown) => void,
): Promise<ResealOutcome> {
  const outcome: ResealOutcome = { resealed: 0, failed: 0 };
  const list = columns.map((column) => `"${column}"`).join(', ');
  for (let after = BEFORE_ALL; ; ) {
    const params: string[] = [after];
    const given = (value: string) => `$${params.push(value)}`;
    const rows: Array<Record<string, string>> = await dataSource.query(
      `SELECT "id", ${list} FROM "${table}"
        WHERE "id" > $1 AND "${columns[0]}" <> ''
          ${company ? `AND "${company.column}" = ${given(company.id)}` : ''}
          ${except ? `AND "${except.column}" IS DISTINCT FROM ${given(except.is)}` : ''}
        ORDER BY "id" LIMIT ${BATCH}`,
      params,
    );
    for (const row of rows) {
      after = row['id'];
      try {
        const read = columns.map((column) => row[column]);
        const written = await reseal(read);
        if (!written) continue;
        const names = Object.keys(written);
        const [, updated] = await dataSource.query(
          `UPDATE "${table}" SET ${names.map((name, index) => `"${name}" = $${index + 2}`).join(', ')}
            WHERE "id" = $1 AND ${columns.map((column, index) => `"${column}" = $${names.length + index + 2}`).join(' AND ')}`,
          [after, ...Object.values(written), ...read],
        );
        if (updated) outcome.resealed++;
      } catch (error) {
        outcome.failed++;
        onFailure(after, error);
      }
    }
    if (rows.length < BATCH) return outcome;
  }
}
