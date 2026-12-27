import { coversPermissions, hasPermission } from './permissions.util';

describe('holding a permission', () => {
  it.each([
    ['the same word', ['customers:view'], true],
    ['the whole module', ['customers:*'], true],
    ['everything in the company', ['*'], true],
    ['another word', ['customers:edit'], false],
    ['another module whose name begins alike', ['customer:*'], false],
    ['nothing', [], false],
    ['nobody signed in', undefined, false],
  ])('with %s', (_, held, expected) => {
    expect(hasPermission(held, ['customers:view'])).toBe(expected);
  });

  it('is holding every one of those asked for', () => {
    expect(hasPermission(['customers:view'], ['customers:view', 'customers:edit'])).toBe(false);
  });

  it('gives a platform permission only by its own name', () => {
    expect(hasPermission(['*', 'platform:*'], ['platform:extensions:publish'])).toBe(false);
    expect(hasPermission(['platform:extensions:publish'], ['platform:extensions:publish'])).toBe(true);
  });

  it('compares what is stored: wildcards on both sides, and words no longer in use', () => {
    expect(coversPermissions(['*'], ['customers:*', 'retired:word'])).toBe(true);
    expect(coversPermissions(['customers:*'], ['customers:*'])).toBe(true);
    expect(coversPermissions(['customers:view'], ['customers:*'])).toBe(false);
    expect(coversPermissions(['customers:*'], ['*'])).toBe(false);
  });
});
