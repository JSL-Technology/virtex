import { returnedRows } from './returned-rows';

/** What is kept, and which version of its shape it was written with. */
export interface VersionedWrite {
  schemaVersion: number;
  payload: unknown;
  /** The revision the writer last saw. `0` means «there was none». */
  baseRevision: number;
}

export interface VersionedRead {
  schemaVersion: number;
  payload: unknown;
  revision: number;
  updatedAt: string;
}

/** A write refused because somebody else wrote in between. */
export interface VersionedConflict {
  conflict: true;
  current: VersionedRead;
}

/** Anything that runs a statement: a repository, a manager, a data source. */
interface Queries {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

interface StoredRow {
  schema_version: number;
  payload: unknown;
  revision: number;
  updated_at: Date;
}

/**
 * One document per key, written only over the revision its writer saw.
 *
 * ## Why not «the last one wins»
 *
 * Two machines open at once write the same row. With «the last one wins», the laptop silently
 * undoes what was just done at the office, and nobody would know until something was missing.
 * Comparing the revision, the server can say «this changed» and give back what it holds.
 *
 * ## Why the comparison is in the UPDATE
 *
 * Reading the revision and then writing leaves a window between the two statements for the other
 * machine's write to slip through. The condition travels in the UPDATE's own `WHERE`, so it is the
 * database that decides, in one operation.
 *
 * It lived in the workspace (`me/workspace`); the preferences needed the very same thing.
 *
 * @param table and @param keys are written in the code of each store, never taken from a request.
 */
export class VersionedDocuments<K extends string> {
  constructor(
    private readonly table: string,
    private readonly keys: readonly K[],
  ) {}

  async read(db: Queries, key: Record<K, string>): Promise<VersionedRead | null> {
    const rows = (await db.query(
      `SELECT "schema_version", "payload", "revision", "updated_at" FROM "${this.table}" WHERE ${this.where()}`,
      this.values(key),
    )) as StoredRow[];
    const row = rows[0];
    if (!row) return null;
    return {
      schemaVersion: row.schema_version,
      payload: row.payload,
      revision: row.revision,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async write(db: Queries, key: Record<K, string>, write: VersionedWrite): Promise<VersionedRead | VersionedConflict> {
    const payload = JSON.stringify(write.payload);
    const written =
      write.baseRevision === 0
        ? await this.insertIfAbsent(db, key, write.schemaVersion, payload)
        : await this.updateIfCurrent(db, key, write.schemaVersion, payload, write.baseRevision);
    if (written) return { ...written, schemaVersion: write.schemaVersion, payload: write.payload };

    const current = await this.read(db, key);
    if (current) return { conflict: true, current };
    // The row the writer had seen is gone — signed out elsewhere, or reset. This is its first write.
    return this.write(db, key, { ...write, baseRevision: 0 });
  }

  async forget(db: Queries, key: Record<K, string>): Promise<void> {
    await db.query(`DELETE FROM "${this.table}" WHERE ${this.where()}`, this.values(key));
  }

  private async insertIfAbsent(db: Queries, key: Record<K, string>, schemaVersion: number, payload: string) {
    const at = this.keys.length;
    const result = await db.query(
      `INSERT INTO "${this.table}" (${this.names()}, "schema_version", "revision", "payload")
       VALUES (${this.keys.map((_, index) => `$${index + 1}`).join(', ')}, $${at + 1}, 1, $${at + 2})
       ON CONFLICT (${this.names()}) DO NOTHING
       RETURNING "revision", "updated_at"`,
      [...this.values(key), schemaVersion, payload],
    );
    return this.stamp(result);
  }

  private async updateIfCurrent(db: Queries, key: Record<K, string>, schemaVersion: number, payload: string, baseRevision: number) {
    const at = this.keys.length;
    const result = await db.query(
      `UPDATE "${this.table}"
          SET "schema_version" = $${at + 1}, "payload" = $${at + 2}, "revision" = "revision" + 1, "updated_at" = now()
        WHERE ${this.where()} AND "revision" = $${at + 3}
        RETURNING "revision", "updated_at"`,
      [...this.values(key), schemaVersion, payload, baseRevision],
    );
    return this.stamp(result);
  }

  private stamp(result: unknown): { revision: number; updatedAt: string } | null {
    const [row] = returnedRows<{ revision: number; updated_at: Date }>(result);
    return row ? { revision: row.revision, updatedAt: row.updated_at.toISOString() } : null;
  }

  private names(): string {
    return this.keys.map((key) => `"${key}"`).join(', ');
  }

  private where(): string {
    return this.keys.map((key, index) => `"${key}" = $${index + 1}`).join(' AND ');
  }

  private values(key: Record<K, string>): string[] {
    return this.keys.map((name) => key[name]);
  }
}
