import { isOneOf } from './is-one-of';

enum Colour {
  RED = 'red',
  BLUE = 'blue',
}

describe('isOneOf', () => {
  it('recognises a value of the list, written as a list or as an enumeration', () => {
    expect(isOneOf(['a', 'b'] as const, 'b')).toBe(true);
    expect(isOneOf(Object.values(Colour), 'blue')).toBe(true);
  });

  it('refuses whatever else may arrive, and never the name of an enumeration in place of its value', () => {
    for (const other of ['c', '', 'BLUE', null, undefined, 0, {}, ['blue']]) expect(isOneOf(Object.values(Colour), other)).toBe(false);
  });
});
