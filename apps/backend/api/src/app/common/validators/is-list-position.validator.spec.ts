import { readListPosition } from './is-list-position.validator';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('a position in a list', () => {
  it.each([
    '2026-12-20 10:00:00.000001',
    '2024-02-29 23:59:59',
    '2026-12-20 10:00:00.5+00',
    '2026-12-20 10:00:00.123456-04:30',
    '1890-01-01 00:00:00+04:40:36',
  ])('reads what the database writes: %s', (at) => {
    expect(readListPosition(`${at}|${ID}`)).toEqual({ at, id: ID });
  });

  // Each of these passes a check of its shape, and PostgreSQL answers «date/time field value out of
  // range» or «time zone displacement out of range».
  it.each([
    '2026-02-31 10:00:00',
    '2026-13-01 10:00:00',
    '0000-01-01 10:00:00',
    '2026-12-20 24:30:00',
    '2026-12-20 10:61:00',
    '2026-12-20 10:00:00+99',
    '2026-12-20 10:00:00+05:99',
  ])('refuses an instant that does not exist: %s', (at) => {
    expect(readListPosition(`${at}|${ID}`)).toBeNull();
  });

  it.each([undefined, null, 5, '', ID, '2026-12-20 10:00:00', `2026-12-20 10:00:00|${ID}x`, `2026-12-20 10:00:00|${ID}\n`])('refuses anything else: %p', (value) => {
    expect(readListPosition(value)).toBeNull();
  });
});
