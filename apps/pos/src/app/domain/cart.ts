import {
  type Discount,
  type LineAmounts,
  chargedLines,
  documentAmounts,
  exceedsDiscountLimit,
  priceBreakAt,
  roundQuantity,
  roundToCurrency,
  sumQuantities,
  typedQuantity,
} from '@virtex/shared/money';
import type { ProductKindValue } from '@virtex/shared/types';

import type { CatalogueItem } from '../core/pos-api.service';

/** The company's currency, which says how many decimals its amounts have; null until the till knows it. */
type Currency = string | null;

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
  kind: ProductKindValue;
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
 * The unit price of a line at a quantity, as the server resolves it: the break of its list that the
 * quantity reaches, else the catalogue price, in the currency's decimals. A till that kept the
 * one-unit price for twelve units would show one total and be refused with `pos.prices_changed` at
 * the counter; one that multiplied a catalogue price of RD$10.3333 before rounding it would show
 * RD$1,033.33 for a hundred the server charges at RD$1,033.00.
 */
export function unitPriceAt(
  pricing: Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'>,
  quantity: number,
  currency: Currency,
): number {
  return roundToCurrency(priceBreakAt(pricing.priceBreaks, quantity)?.price ?? pricing.cataloguePrice ?? pricing.price, currency);
}

function pricingOf(item: CatalogueItem): Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'> {
  return {
    price: Number(item.price),
    cataloguePrice: item.cataloguePrice === undefined ? Number(item.price) : Number(item.cataloguePrice),
    priceBreaks: item.priceBreaks ?? [],
  };
}

/** A line as it is charged: its discount is its own plus its share of the ticket's, what the server receives. */
export interface PricedLine extends LineAmounts {
  line: CartLine;
}

/**
 * Every line as the sale charges it, worked out as the server does: the arithmetic is one, and shared.
 * The server stays the authority — it re-prices from the catalogue and refuses a sale whose customer
 * saw a different amount (`pos.totals_changed`) — and a sale signed without a connection carries these
 * very figures.
 */
export function priceLines(lines: readonly CartLine[], ticket: Discount | null, currency: Currency): PricedLine[] {
  const stated = lines.map(({ quantity, price, taxRate, discount }) => ({ quantity, unitPrice: price, taxRate, discount }));
  return chargedLines(stated, ticket, currency).map((amounts, index) => ({ line: lines[index], ...amounts }));
}

/** A line on its own, with its own discount only: what the ticket shows on it. */
export function lineAlone(line: CartLine, currency: Currency): LineAmounts {
  return priceLines([line], null, currency)[0];
}

/** What the ticket comes to. `discount` is every one on it: the lines' own and their shares of the ticket's. */
export interface CartTotals extends LineAmounts {
  /** Units on the ticket. */
  units: number;
  /** The single rate on the ticket, or null when its lines carry different ones. */
  rate: number | null;
}

export function cartTotals(priced: readonly PricedLine[], standardRate: number, currency: Currency): CartTotals {
  const rates = [...new Set(priced.map(({ line }) => line.taxRate))];
  return {
    ...documentAmounts(priced, currency),
    units: sumQuantities(priced.map(({ line }) => line.quantity)),
    rate: rates.length === 0 ? standardRate : rates.length === 1 ? rates[0] : null,
  };
}

/** The first line whose discount is more than a cashier grants on their own: the one the server would name. */
export function firstPastDiscountLimit(priced: readonly PricedLine[], limitBps: number, currency: Currency): PricedLine | null {
  return priced.find((line) => exceedsDiscountLimit(line, limitBps, currency)) ?? null;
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
  currency: Currency,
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
              price: unitPriceAt(line, wanted, currency),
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
        price: unitPriceAt(pricing, wanted, currency),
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
  currency: Currency,
): CartChange {
  const line = lines.find((l) => l.productId === productId);
  if (!line) return { lines: [...lines] };
  // A weighed line keeps its fraction (to the server's six decimals); any other counts units.
  const qty = line.weighed ? typedQuantity(quantity) : Math.floor(Number(quantity) || 0);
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
        ? { ...l, quantity: qty, price: unitPriceAt(l, qty, currency), ...(l.serials ? { serials: l.serials.slice(0, qty) } : {}) }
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
  currency: Currency,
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
        price: unitPriceAt(pricing, line.quantity, currency),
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
