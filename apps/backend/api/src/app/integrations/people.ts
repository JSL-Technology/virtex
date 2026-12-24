import type { EntityManager } from 'typeorm';

export async function namesOf(manager: EntityManager, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows: Array<{ id: string; name: string }> = await manager.query(
    `SELECT "id", btrim(concat_ws(' ', "firstName", "lastName")) AS name FROM "users" WHERE "id" = ANY($1::uuid[])`,
    [[...new Set(ids)]],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}
