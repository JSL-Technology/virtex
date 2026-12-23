import type { EntityManager } from 'typeorm';

/**
 * Waits its turn for what the names stand for, in order of arrival, until the transaction ends.
 *
 * For the rows a whole company waits for: its next fiscal number, the product every till sells.
 * PostgreSQL does not serve a row in order. Whoever waits for one is woken when it changes, goes to
 * its new version and finds there somebody who has just come: with eighteen tills on one product,
 * half of the sales took 0.3 s and one in twenty took eleven (R-15). An advisory lock does have a
 * queue. It decides nothing: the row is still locked afterwards, and that is what makes it right.
 *
 * Several names are taken in their own order, whatever the one given, so that two callers never wait
 * for each other.
 */
export async function firstComeFirstServed(manager: EntityManager, names: Iterable<string>): Promise<void> {
  const turns = [...new Set(names)].sort();
  if (turns.length === 0) return;
  await manager.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(turn.name, 0)) FROM (SELECT name FROM unnest($1::text[]) WITH ORDINALITY AS given(name, place) ORDER BY place) turn`,
    [turns],
  );
}
