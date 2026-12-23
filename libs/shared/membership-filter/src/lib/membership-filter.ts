/**
 * Whether a text belongs to a large set, answered from a file a tenth of the set's size.
 *
 * A till that has lost the server cannot ask whether a tax number is registered, and handing it the
 * registry would put some three hundred thousand people's numbers on every counter (ADR-0034). It is
 * handed this instead: a member is always recognised, a stranger almost never — one in 256 is with
 * eight bits, one in 65,536 with sixteen — and the members cannot be read out of it.
 *
 * It is an xor filter (Graf and Lemire, «Xor Filters: Faster and Smaller Than Bloom and Cuckoo
 * Filters», 2020). A set that changes needs a new filter. The same set makes the same bytes, in the
 * same order, on any machine.
 */

/** How long a member's print is: what decides how often a stranger is taken for one. */
export type PrintBits = 8 | 16;

/** The layout below. A reader refuses any other, rather than answer nonsense with it. */
const LAYOUT = 1;
/** Layout, bits, two spare; the seed; the length of a segment. */
const HEADER_BYTES = 12;
/** Fewer slots than this for each member, and the members seldom fit. */
const SLOTS_PER_MEMBER = 1.23;
const SPARE_SLOTS = 32;
/** A seed fails about one time in a thousand: past this many something else is wrong. */
const MAX_SEEDS = 64;
/** How many members are worked on between one pause and the next. */
const MEMBERS_PER_TURN = 16_384;

/**
 * @param pause called now and then while it works, so a server goes on answering meanwhile. Building
 * one of four hundred thousand takes under a second of processor.
 */
export async function buildMembershipFilter(members: Iterable<string>, bits: PrintBits, pause?: () => Promise<void>): Promise<Uint8Array<ArrayBuffer>> {
  const keys = [...new Set(members)];
  const segment = keys.length === 0 ? 0 : Math.ceil((keys.length * SLOTS_PER_MEMBER + SPARE_SLOTS) / 3);
  for (let seed = 1; seed <= MAX_SEEDS; seed++) {
    const slots = await arrange(keys, seed, segment, pause);
    if (slots) return written(await printed(slots, segment, bits, pause), seed, segment, bits);
  }
  throw new Error(`No seed arranged ${keys.length} members`);
}

export class MembershipFilter {
  private constructor(
    private readonly prints: Uint8Array | Uint16Array,
    private readonly seed: number,
    private readonly segment: number,
    private readonly bits: PrintBits,
  ) {}

  /** Null for bytes that are not a filter this code can read. */
  static read(bytes: Uint8Array): MembershipFilter | null {
    if (bytes.length < HEADER_BYTES || bytes[0] !== LAYOUT || (bytes[1] !== 8 && bytes[1] !== 16)) return null;
    const bits = bytes[1];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const segment = view.getUint32(8, true);
    const slots = segment * 3;
    if (bytes.length !== HEADER_BYTES + (slots * bits) / 8) return null;
    if (bits === 8) return new MembershipFilter(bytes.slice(HEADER_BYTES), view.getUint32(4, true), segment, bits);
    const prints = new Uint16Array(slots);
    for (let slot = 0; slot < slots; slot++) prints[slot] = view.getUint16(HEADER_BYTES + slot * 2, true);
    return new MembershipFilter(prints, view.getUint32(4, true), segment, bits);
  }

  /** Always true of a member, and of a stranger once in as many as the prints allow. */
  has(value: string): boolean {
    if (this.segment === 0) return false;
    const [low, high] = hashOf(value, this.seed);
    const [first, second, third] = placesOf(low, high, this.segment);
    return (this.prints[first] ^ this.prints[second] ^ this.prints[third]) === printOf(low, high, this.bits);
  }
}

/** Every member with the slot that is its alone, in the order they were set aside; null when the seed does not serve. */
interface Arrangement {
  low: Uint32Array;
  high: Uint32Array;
  /** Members, last set aside first to be printed. */
  order: Uint32Array;
  own: Uint32Array;
}

/** Sets aside, one after another, a member that is alone in one of its three slots, until none is left. */
async function arrange(keys: readonly string[], seed: number, segment: number, pause?: () => Promise<void>): Promise<Arrangement | null> {
  const low = new Uint32Array(keys.length);
  const high = new Uint32Array(keys.length);
  const slots = segment * 3;
  const occupants = new Uint32Array(slots);
  /** The occupants' numbers, xored: with one left, it is that one's. */
  const mixed = new Uint32Array(slots);
  for (let key = 0; key < keys.length; key++) {
    if (key % MEMBERS_PER_TURN === 0) await pause?.();
    [low[key], high[key]] = hashOf(keys[key], seed);
    for (const place of placesOf(low[key], high[key], segment)) {
      occupants[place]++;
      mixed[place] ^= key;
    }
  }

  const alone: number[] = [];
  for (let slot = 0; slot < slots; slot++) if (occupants[slot] === 1) alone.push(slot);
  const order = new Uint32Array(keys.length);
  const own = new Uint32Array(keys.length);
  let settled = 0;
  while (alone.length > 0) {
    const slot = alone.pop() as number;
    if (occupants[slot] !== 1) continue;
    if (settled % MEMBERS_PER_TURN === 0) await pause?.();
    const key = mixed[slot];
    order[settled] = key;
    own[settled++] = slot;
    for (const place of placesOf(low[key], high[key], segment)) {
      occupants[place]--;
      mixed[place] ^= key;
      if (occupants[place] === 1) alone.push(place);
    }
  }
  return settled === keys.length ? { low, high, order, own } : null;
}

/** The last one set aside goes first: whatever the others write later, its own slot settles its print. */
async function printed({ low, high, order, own }: Arrangement, segment: number, bits: PrintBits, pause?: () => Promise<void>): Promise<Uint16Array> {
  const prints = new Uint16Array(segment * 3);
  for (let turn = order.length - 1; turn >= 0; turn--) {
    if (turn % MEMBERS_PER_TURN === 0) await pause?.();
    const key = order[turn];
    let print = printOf(low[key], high[key], bits);
    for (const place of placesOf(low[key], high[key], segment)) if (place !== own[turn]) print ^= prints[place];
    prints[own[turn]] = print;
  }
  return prints;
}

function written(prints: Uint16Array, seed: number, segment: number, bits: PrintBits): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEADER_BYTES + (prints.length * bits) / 8);
  const view = new DataView(bytes.buffer);
  bytes[0] = LAYOUT;
  bytes[1] = bits;
  view.setUint32(4, seed, true);
  view.setUint32(8, segment, true);
  if (bits === 8) bytes.set(prints, HEADER_BYTES);
  else prints.forEach((print, slot) => view.setUint16(HEADER_BYTES + slot * 2, print, true));
  return bytes;
}

/** Sixty-four bits of a text, as two halves (cyrb53's two lanes, by bryc, in the public domain). */
function hashOf(value: string, seed: number): [low: number, high: number] {
  let low = 0xdeadbeef ^ seed;
  let high = 0x41c6ce57 ^ seed;
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at);
    low = Math.imul(low ^ code, 2654435761);
    high = Math.imul(high ^ code, 1597334677);
  }
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  return [low >>> 0, high >>> 0];
}

/** A slot in each of the three segments. */
function placesOf(low: number, high: number, segment: number): [number, number, number] {
  const third = Math.imul(low ^ ((high << 15) | (high >>> 17)), 0x9e3779b1) >>> 0;
  return [within(low, segment), segment + within(high, segment), 2 * segment + within(third, segment)];
}

function within(hash: number, segment: number): number {
  return Math.floor((hash / 0x1_0000_0000) * segment);
}

function printOf(low: number, high: number, bits: PrintBits): number {
  return Math.imul(high ^ (low >>> 15), 0x85ebca6b) >>> (32 - bits);
}
