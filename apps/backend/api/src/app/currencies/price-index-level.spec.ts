import { trimLevel } from './price-indices.service';

/** A price-index level as it was published, from the way the column stores it. */
describe('trimLevel', () => {
  it.each([
    ['7694.0072000000', '7694.0072'],
    ['5.000', '5'],
    ['120.0100', '120.01'],
    ['0.0001000', '0.0001'],
    ['0.000', '0'],
    ['1000', '1000'],
    ['1000.000', '1000'],
  ])('%s → %s', (stored, published) => {
    expect(trimLevel(stored)).toBe(published);
  });

  it('takes linear time on a long run of zeros that does not end the value', () => {
    // `/0+$/` is tried from every position of such a run: quadratic, and a level can arrive from a
    // request before it is validated. Two hundred thousand zeros must not cost a noticeable moment.
    const hostile = `1.${'0'.repeat(200_000)}1`;
    const started = performance.now();
    expect(trimLevel(hostile)).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(250);
  });
});
