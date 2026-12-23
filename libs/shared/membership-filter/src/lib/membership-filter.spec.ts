import { MembershipFilter, buildMembershipFilter } from './membership-filter';

const numbers = (count: number, from = 0) => Array.from({ length: count }, (_, n) => String(199_000_000 + from + n));
const read = async (members: Iterable<string>, bits: 8 | 16) => MembershipFilter.read(await buildMembershipFilter(members, bits)) as MembershipFilter;

describe('membership filter', () => {
  it.each([8, 16] as const)('recognises every member with %i bits, whatever their length', async (bits) => {
    const members = [...numbers(20_000), ...numbers(5_000).map((number) => `99${number}`)];
    const filter = await read(members, bits);
    expect(members.filter((member) => !filter.has(member))).toEqual([]);
  });

  it('takes a stranger for a member about as often as its bits say, and no more', async () => {
    const strangers = numbers(200_000, 1_000_000);
    const rate = async (bits: 8 | 16) => {
      const filter = await read(numbers(20_000), bits);
      return strangers.filter((stranger) => filter.has(stranger)).length / strangers.length;
    };
    const eight = await rate(8);
    expect(eight).toBeGreaterThan(1 / 256 / 1.3);
    expect(eight).toBeLessThan((1 / 256) * 1.3);
    expect(await rate(16)).toBeLessThan(1 / 10_000);
  });

  it('takes a tenth of what the numbers do, and the same bytes every time', async () => {
    const members = numbers(50_000);
    const bytes = await buildMembershipFilter(members, 8);
    expect(bytes.length).toBeLessThan(50_000 * 1.25);
    expect(await buildMembershipFilter([...members, ...members], 8)).toEqual(bytes);
  });

  it('serves for none, one and a few', async () => {
    expect((await read([], 8)).has('199000013')).toBe(false);
    for (const count of [1, 2, 3, 45]) {
      const filter = await read(numbers(count), 16);
      expect(numbers(count).every((member) => filter.has(member))).toBe(true);
    }
  });

  it('lets others work while it builds', async () => {
    const pause = jest.fn().mockResolvedValue(undefined);
    await buildMembershipFilter(numbers(40_000), 8, pause);
    expect(pause.mock.calls.length).toBeGreaterThan(5);
  });

  it('reads nothing out of bytes that are not one of its filters', async () => {
    const bytes = await buildMembershipFilter(numbers(100), 8);
    expect(MembershipFilter.read(bytes.slice(0, -1))).toBeNull();
    expect(MembershipFilter.read(new Uint8Array())).toBeNull();
    const other = bytes.slice();
    other[0] = 2;
    expect(MembershipFilter.read(other)).toBeNull();
  });

  it('can be read where it lies inside a larger buffer', async () => {
    const bytes = await buildMembershipFilter(numbers(100), 16);
    const larger = new Uint8Array(bytes.length + 5);
    larger.set(bytes, 5);
    expect(MembershipFilter.read(larger.subarray(5))?.has('199000001')).toBe(true);
  });
});
