import { ConnectionTurns, turnsFor } from './connection-turns';

/** Requests never hold the whole pool: what one of them needs for a moment has to be there. */
describe('ConnectionTurns', () => {
  it.each([
    [1, 1],
    [2, 1],
    [4, 3],
    [10, 7],
    [20, 15],
    [100, 75],
  ])('of a pool of %i, requests may hold %i', (pool, turns) => {
    expect(turnsFor(pool)).toBe(turns);
  });

  it('gives turns in the order they were asked for, one for each given back', async () => {
    const turns = new ConnectionTurns(1, 1_000);
    const order: string[] = [];
    const first = await turns.take();
    const second = turns.take().then((back) => (order.push('second'), back));
    const third = turns.take().then((back) => (order.push('third'), back));
    await Promise.resolve();
    expect(order).toEqual([]);
    first();
    first(); // Twice, as an error and its cleanup may both do: it is still one turn.
    const back = await second;
    expect(order).toEqual(['second']);
    back();
    (await third)();
    // And with nobody waiting the turn is free again.
    await expect(turns.take()).resolves.toEqual(expect.any(Function));
  });

  it('refuses with a 503 what waited too long, and does not count it any more', async () => {
    const turns = new ConnectionTurns(1, 20);
    const held = await turns.take();
    await expect(turns.take()).rejects.toMatchObject({ status: 503, messageKey: 'errors.server_busy', code: 'SERVER_BUSY' });
    held();
    const next = await turns.take();
    await expect(turns.take()).rejects.toMatchObject({ status: 503 });
    next();
  });
});
