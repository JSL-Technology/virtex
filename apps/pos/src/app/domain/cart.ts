import type { CatalogueItem, PosSaleItemPayload } from '../core/pos-api.service';
import { fromCents, toCents } from '@virtex/shared/money';
import { round2, roundQuantity, sum } from './money';

/**
 * A discount the cashier granted: a share of the amount, or an amount off it (audit 2026-11-07,
 * INV-04). On a line it comes off the line's amount before tax; on the ticket, off what each line
 * comes to after its own.
 */
export interface Discount {
  kind: 'percent' | 'amount';
  /** Percent: 0–100 (10 = 10 %). Amount: in the currency. */
  value: number;
}

/** One line of the open ticket. */
export interface CartLine {
  productId: string;
  name: string;
  sku: string | null;
  /** Unit price before tax, as the catalogue held it when the line was added (or last repriced). */
  price: number;
  quantity: number;
  /** The server-resolved rate (`CatalogueItem.taxRate`). */
  taxRate: number;
  kind: 'GOOD' | 'SERVICE';
  /** On hand when the catalogue was last loaded; a service has no limit. */
  stock: number;
  /** What `price` is derived from at each quantity; see {@link unitPriceAt}. */
  cataloguePrice?: number;
  priceBreaks?: ReadonlyArray<{ minQuantity: number; price: number }>;
  /** The line's own discount; absent or null: none. Kept as granted when the quantity changes. */
  discount?: Discount | null;
  /**
   * For a product tracked by serial number (V4): the serial of each unit, as scanned — one per
   * unit, so the line's quantity is their count. Absent for any other product.
   */
  serials?: string[];
  /**
   * Sold by weight (V6): its quantity is what the scale or the label said, to the thousandth or
   * finer, never rounded to a whole unit.
   */
  weighed?: boolean;
  /** The unit a weighed line is measured in (`KG`, `LB`…), for the screen and the ticket. */
  unit?: string;
}

/**
 * The unit price of a line at a quantity — the server's rule (`PriceResolver` + `pickBreak`): the
 * break with the largest minimum the quantity reaches, else the catalogue price, to the cent. A
 * till that kept the one-unit price for twelve units would show one total and be refused with
 * `pos.prices_changed` at the counter; one that multiplied a catalogue price of RD$10.3333 before
 * rounding it would show RD$1,033.33 for a hundred the server charges at RD$1,033.00.
 */
export function unitPriceAt(
  pricing: Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'>,
  quantity: number,
): number {
  const breaks = pricing.priceBreaks ?? [];
  let best: { minQuantity: number; price: number } | null = null;
  for (const candidate of breaks) {
    if (candidate.minQuantity <= quantity + 1e-9 && (!best || candidate.minQuantity > best.minQuantity)) best = candidate;
  }
  return round2(Number(best?.price ?? pricing.cataloguePrice ?? pricing.price));
}

function pricingOf(item: CatalogueItem): Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'> {
  return {
    price: Number(item.price),
    cataloguePrice: item.cataloguePrice === undefined ? Number(item.price) : Number(item.cataloguePrice),
    priceBreaks: item.priceBreaks ?? [],
  };
}

export interface CartTotals {
  /** What the lines come to before their discounts. */
  gross: number;
  /** Every discount on the ticket: the lines' own and their shares of the ticket's. */
  discount: number;
  /** What the lines come to after the discounts, before tax: what the server calls the subtotal. */
  subtotal: number;
  tax: number;
  total: number;
  /** Units on the ticket. */
  units: number;
  /** The single rate on the ticket, or null when its lines carry different ones. */
  rate: number | null;
}

/**
 * Each line priced exactly as the server prices it: per line, rounded to the cent, then summed.
 * The server stays the authority — it re-prices from the catalogue and refuses a sale whose
 * customer saw a different amount (`pos.totals_changed`) — so this only has to agree with it.
 */
export function lineGross(line: Pick<CartLine, 'price' | 'quantity'>): number {
  return round2(line.price * line.quantity);
}

/**
 * A discount as the till keeps it: a positive percentage of at most 100 (to the hundredth), or a
 * positive amount to the cent. Anything else — nothing, zero, a negative, a value that is not a
 * number, a kind the till does not know — is no discount.
 */
export function normalizeDiscount(discount: Discount | null | undefined): Discount | null {
  if (!discount) return null;
  const value = Number(discount.value);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (discount.kind === 'percent') return { kind: 'percent', value: Math.min(100, round2(value)) };
  if (discount.kind === 'amount') {
    const amount = round2(value);
    return amount > 0 ? { kind: 'amount', value: amount } : null;
  }
  return null;
}

/** What a discount takes off `amount`: to the cent, never less than nothing nor more than all of it. */
export function discountOff(discount: Discount | null | undefined, amount: number): number {
  if (!discount || !(Number(discount.value) > 0) || !(amount > 0)) return 0;
  const off =
    discount.kind === 'percent'
      ? round2((amount * Math.min(100, Number(discount.value))) / 100)
      : round2(Number(discount.value));
  return Math.min(amount, Math.max(0, off));
}

/** The line's own discount, off its amount before tax. */
export function lineDiscount(line: Pick<CartLine, 'price' | 'quantity' | 'discount'>): number {
  return discountOff(line.discount, lineGross(line));
}

/** The line on its own, after its own discount and before tax: what the ticket shows on the line. */
export function lineSubtotal(line: Pick<CartLine, 'price' | 'quantity' | 'discount'>): number {
  return round2(lineGross(line) - lineDiscount(line));
}

export function lineTax(line: Pick<CartLine, 'price' | 'quantity' | 'taxRate' | 'discount'>): number {
  return round2(lineSubtotal(line) * line.taxRate);
}

export function lineTotal(line: Pick<CartLine, 'price' | 'quantity' | 'taxRate' | 'discount'>): number {
  return round2(lineSubtotal(line) + lineTax(line));
}

/** A line as it is charged: before the discounts, the discounts, and what is left, with its tax. */
export interface PricedLine {
  line: CartLine;
  gross: number;
  /** The line's own discount plus its share of the ticket's: what the server receives. */
  discount: number;
  subtotal: number;
  tax: number;
  total: number;
}

/**
 * The ticket's discount, line by line. A percentage comes off each line; an amount is spread over
 * the lines in proportion to what each comes to after its own discount, by largest remainder, so
 * the shares add up to it exactly and none exceeds its line.
 */
function ticketShares(rest: readonly number[], ticket: Discount | null | undefined): number[] {
  if (!ticket || !(Number(ticket.value) > 0)) return rest.map(() => 0);
  if (ticket.kind === 'percent') return rest.map((amount) => discountOff(ticket, amount));
  const cents = rest.map((amount) => toCents(amount));
  const available = cents.reduce((total, value) => total + value, 0);
  const wanted = Math.min(toCents(Number(ticket.value)), available);
  if (wanted <= 0) return rest.map(() => 0);
  const exact = cents.map((value) => (wanted * value) / available);
  const shares = exact.map(Math.floor);
  let left = wanted - shares.reduce((total, value) => total + value, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - shares[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    shares[index] += 1;
    left -= 1;
  }
  return shares.map((value) => fromCents(value));
}

/** Every line as the sale charges it: its own discount, then its share of the ticket's, then tax. */
export function priceLines(lines: readonly CartLine[], ticket: Discount | null = null): PricedLine[] {
  const own = lines.map(lineDiscount);
  const shares = ticketShares(
    lines.map((line, index) => round2(lineGross(line) - own[index])),
    ticket,
  );
  return lines.map((line, index) => {
    const gross = lineGross(line);
    const discount = round2(own[index] + shares[index]);
    const subtotal = round2(gross - discount);
    const tax = round2(subtotal * line.taxRate);
    return { line, gross, discount, subtotal, tax, total: round2(subtotal + tax) };
  });
}

/** The sale's lines as the server takes them: each with the discount it carries, and its serials. */
export function saleItems(lines: readonly PricedLine[]): PosSaleItemPayload[] {
  return lines.map(({ line, discount }) => ({
    productId: line.productId,
    productName: line.name,
    price: line.price,
    quantity: line.quantity,
    ...(discount > 0 ? { discountAmount: discount } : {}),
    ...(line.serials?.length ? { lots: line.serials.map((code) => ({ code, quantity: 1 })) } : {}),
  }));
}

export function cartTotals(
  lines: readonly CartLine[],
  standardRate = 0,
  ticket: Discount | null = null,
): CartTotals {
  const priced = priceLines(lines, ticket);
  const subtotal = sum(priced.map((line) => line.subtotal));
  const tax = sum(priced.map((line) => line.tax));
  const rates = [...new Set(lines.map((line) => line.taxRate))];
  return {
    gross: sum(priced.map((line) => line.gross)),
    discount: sum(priced.map((line) => line.discount)),
    subtotal,
    tax,
    total: round2(subtotal + tax),
    units: lines.reduce((acc, line) => acc + line.quantity, 0),
    rate:
      rates.length === 0 ? standardRate : rates.length === 1 ? rates[0] : null,
  };
}

/** Basis points in the whole: 10000 bps = 100 %. */
const WHOLE_BPS = 10_000;

/**
 * Whether a line's discount is more than a cashier grants on their own: the server's rule
 * (`exceedsCashierDiscountLimit`). The allowance is rounded up to the cent, so a ticket discount
 * within the limit, spread to the cent, is never refused for that cent.
 */
export function exceedsDiscountLimit(discount: number, gross: number, limitBps: number): boolean {
  const discountCents = toCents(discount);
  if (discountCents <= 0) return false;
  const allowance = Math.ceil((toCents(gross) * Math.max(0, Math.min(WHOLE_BPS, limitBps))) / WHOLE_BPS);
  return discountCents > allowance;
}

/**
 * The first line whose discount — its own plus its share of the ticket's — is more than a cashier
 * grants on their own; null when none is. The line the server would name refusing the sale.
 */
export function firstPastDiscountLimit(
  lines: readonly CartLine[],
  ticket: Discount | null,
  limitBps: number,
): PricedLine | null {
  return priceLines(lines, ticket).find((priced) => exceedsDiscountLimit(priced.discount, priced.gross, limitBps)) ?? null;
}

/** A good is out of stock when none is on hand; a service never is. */
export function isOutOfStock(
  item: Pick<CatalogueItem, 'kind' | 'stock'>,
): boolean {
  return item.kind !== 'SERVICE' && Number(item.stock ?? 0) <= 0;
}

export type CartChange = {
  lines: CartLine[];
  refused?:
    | { reason: 'not_enough_stock'; available: number }
    /** A serial product takes a unit only with its serial scanned. */
    | { reason: 'serial_required' }
    /** That serial is already on the ticket: one unit cannot be sold twice. */
    | { reason: 'serial_repeated'; serial: string };
};

/** Whether the till must scan each unit's serial number before it is sold (V4). */
export function needsSerial(item: Pick<CatalogueItem, 'trackingMethod'>): boolean {
  return item.trackingMethod === 'SERIAL_NUMBER';
}

/** A serial as the server keeps it: trimmed, in capitals. */
export function normaliseSerial(serial: string): string {
  return serial.trim().toUpperCase();
}

/**
 * Add `quantity` of a product. A good cannot be sold beyond what is on hand — the server refuses
 * the whole sale when one line is short — so it is said at the counter, on the item, before the
 * cashier charges the customer.
 */
export function addToCart(
  lines: readonly CartLine[],
  item: CatalogueItem,
  quantity = 1,
  /** For a serial product: the unit's serial; it then adds exactly that one unit. */
  serial?: string,
): CartChange {
  const existing = lines.find((line) => line.productId === item.id);
  if (needsSerial(item)) {
    const code = normaliseSerial(serial ?? '');
    if (!code) return { lines: [...lines], refused: { reason: 'serial_required' } };
    if (lines.some((line) => line.serials?.includes(code))) {
      return { lines: [...lines], refused: { reason: 'serial_repeated', serial: code } };
    }
    quantity = 1;
  }
  const wanted = roundQuantity((existing?.quantity ?? 0) + quantity);
  if (item.kind !== 'SERVICE' && wanted > Number(item.stock ?? 0)) {
    return {
      lines: [...lines],
      refused: {
        reason: 'not_enough_stock',
        available: Number(item.stock ?? 0),
      },
    };
  }
  const serials = needsSerial(item) ? [normaliseSerial(serial ?? '')] : undefined;
  if (existing) {
    return {
      lines: lines.map((line) =>
        line.productId === item.id
          ? {
              ...line,
              quantity: wanted,
              price: unitPriceAt(line, wanted),
              ...(serials ? { serials: [...(line.serials ?? []), ...serials] } : {}),
            }
          : line,
      ),
    };
  }
  const pricing = pricingOf(item);
  return {
    lines: [
      ...lines,
      {
        productId: item.id,
        name: item.name,
        sku: item.sku,
        ...pricing,
        // The quantity as the server keeps it (six decimals): a scale reading can carry more.
        price: unitPriceAt(pricing, wanted),
        quantity: wanted,
        taxRate: Number(item.taxRate) || 0,
        kind: item.kind,
        stock: Number(item.stock ?? 0),
        ...(serials ? { serials } : {}),
        ...(item.weighed ? { weighed: true, unit: item.unitOfMeasure } : {}),
      },
    ],
  };
}

/** Set a line's quantity; zero or less removes it. Bounded by stock for goods. */
export function setQuantity(
  lines: readonly CartLine[],
  productId: string,
  quantity: number,
): CartChange {
  const line = lines.find((l) => l.productId === productId);
  if (!line) return { lines: [...lines] };
  // A weighed line keeps its fraction (to the server's six decimals); any other counts units.
  const qty = line.weighed ? roundQuantity(Number(quantity) || 0) : Math.floor(Number(quantity) || 0);
  if (qty <= 0)
    return { lines: lines.filter((l) => l.productId !== productId) };
  if (line.serials) {
    // A serial line grows only by scanning; lowering it lets go of the last units scanned.
    if (qty > line.serials.length) return { lines: [...lines], refused: { reason: 'serial_required' } };
  }
  if (line.kind !== 'SERVICE' && qty > line.stock) {
    return {
      lines: [...lines],
      refused: { reason: 'not_enough_stock', available: line.stock },
    };
  }
  return {
    lines: lines.map((l) =>
      l.productId === productId
        ? { ...l, quantity: qty, price: unitPriceAt(l, qty), ...(l.serials ? { serials: l.serials.slice(0, qty) } : {}) }
        : l,
    ),
  };
}

/**
 * Bring every open line to the catalogue's current price, rate and stock; drop lines whose product
 * is no longer sold. What the till does when the server says the prices moved under it.
 */
export function repriceCart(
  lines: readonly CartLine[],
  catalogue: readonly CatalogueItem[],
): CartLine[] {
  const byId = new Map(catalogue.map((item) => [item.id, item]));
  return lines.flatMap((line) => {
    const item = byId.get(line.productId);
    if (!item) return [];
    const pricing = pricingOf(item);
    return [
      {
        ...line,
        name: item.name,
        ...pricing,
        price: unitPriceAt(pricing, line.quantity),
        taxRate: Number(item.taxRate) || 0,
        stock: Number(item.stock ?? 0),
      },
    ];
  });
}

/**
 * The catalogue item a scan or a typed code names: an exact barcode or SKU match, case-insensitive.
 * A handheld scanner types the code and Enter into the focused search box, so this is the whole of
 * barcode support — no driver, no device pairing.
 */
export function findByCode(
  catalogue: readonly CatalogueItem[],
  code: string,
): CatalogueItem | undefined {
  const wanted = code.trim().toLocaleLowerCase();
  if (!wanted) return undefined;
  return catalogue.find(
    (item) =>
      item.barcode?.toLocaleLowerCase() === wanted ||
      item.sku?.toLocaleLowerCase() === wanted,
  );
}

/** Name, SKU or barcode contain the term; optionally within one category. */
export function filterCatalogue(
  catalogue: readonly CatalogueItem[],
  term: string,
  categoryId: string | null = null,
): CatalogueItem[] {
  const wanted = term.trim().toLocaleLowerCase();
  return catalogue.filter((item) => {
    if (categoryId && item.categoryId !== categoryId) return false;
    if (!wanted) return true;
    return (
      item.name.toLocaleLowerCase().includes(wanted) ||
      (item.sku ?? '').toLocaleLowerCase().includes(wanted) ||
      (item.barcode ?? '').toLocaleLowerCase().includes(wanted)
    );
  });
}
