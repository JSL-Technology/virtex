import { parseReturnPercent } from './kit/returns';

/** A percentage stated for a return: read only when it can be read one way (R-11). */
describe('a percentage stated for a return', () => {
  it.each([
    ['0', 0],
    ['6.19', 6.19],
    ['60 %', 60],
    ['100%', 100],
    [' 12.3456 ', 12.3456],
  ])('reads %s', (raw, expected) => {
    expect(parseReturnPercent(raw)).toBe(expected);
  });

  it.each(['6,19', '100.01', '-1', '1e2', '6.12345', '.5', '% 5', 'seis', '', null, undefined])('refuses %s', (raw) => {
    expect(parseReturnPercent(raw)).toBeNull();
  });
});
