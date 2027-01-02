import type { CatalogueItem } from '../core/pos-api.service';
import { priceRetailLines } from '@virtex/shared/types';
import { roundMoney, sumMoney } from './money';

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
}

/**
 * The unit price of a line at a quantity — the server's rule (`PriceResolver` + `pickBreak`): the
 * break with the largest minimum the quantity reaches, else the catalogue price, in the currency's
 * minor units (`currency`; two decimals when it is not known yet) — as the server rounds it. A
 * till that kept the one-unit price for twelve units would show one total and be refused with
 * `pos.prices_changed` at the counter; one that multiplied a catalogue price of RD$10.3333 before
 * rounding it would show RD$1,033.33 for a hundred the server charges at RD$1,033.00.
 */
export function unitPriceAt(
  pricing: Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'>,
  quantity: number,
  currency = '',
): number {
  const breaks = pricing.priceBreaks ?? [];
  let best: { minQuantity: number; price: number } | null = null;
  for (const candidate of breaks) {
    if (candidate.minQuantity <= quantity + 1e-9 && (!best || candidate.minQuantity > best.minQuantity)) best = candidate;
  }
  return roundMoney(Number(best?.price ?? pricing.cataloguePrice ?? pricing.price), currency);
}

function pricingOf(item: CatalogueItem): Pick<CartLine, 'price' | 'cataloguePrice' | 'priceBreaks'> {
  return {
    price: Number(item.price),
    cataloguePrice: item.cataloguePrice === undefined ? Number(item.price) : Number(item.cataloguePrice),
    priceBreaks: item.priceBreaks ?? [],
  };
}

export interface CartTotals {
  subtotal: number;
  tax: number;
  total: number;
  /** Units on the ticket. */
  units: number;
  /** The single rate on the ticket, or null when its lines carry different ones. */
  rate: number | null;
}

/**
 * Each line priced exactly as the server prices it (ARQ-05): `priceRetailLines`, the same arithmetic
 * as the API's tax engine — per line rounded to the currency's minor units, then summed — and held
 * to it by a parity test. The server stays the authority: it re-prices the sale through the engine
 * and refuses one whose customer saw a different amount (`pos.totals_changed`).
 */
export function lineSubtotal(
  line: Pick<CartLine, 'price' | 'quantity'>,
  currency = '',
): number {
  return roundMoney(line.price * line.quantity, currency);
}

export function lineTax(
  line: Pick<CartLine, 'price' | 'quantity' | 'taxRate'>,
  currency = '',
): number {
  return roundMoney(lineSubtotal(line, currency) * line.taxRate, currency);
}

export function lineTotal(
  line: Pick<CartLine, 'price' | 'quantity' | 'taxRate'>,
  currency = '',
): number {
  return sumMoney([lineSubtotal(line, currency), lineTax(line, currency)], currency);
}

export function cartTotals(
  lines: readonly CartLine[],
  currency: string,
  standardRate = 0,
): CartTotals {
  const priced = priceRetailLines(
    lines.map((line) => ({ unitPrice: line.price, quantity: line.quantity, taxRate: line.taxRate })),
    currency,
  );
  const rates = [...new Set(lines.map((line) => line.taxRate))];
  return {
    subtotal: priced.subtotal,
    tax: priced.tax,
    total: priced.total,
    units: lines.reduce((acc, line) => acc + line.quantity, 0),
    rate:
      rates.length === 0 ? standardRate : rates.length === 1 ? rates[0] : null,
  };
}

/** A good is out of stock when none is on hand; a service never is. */
export function isOutOfStock(
  item: Pick<CatalogueItem, 'kind' | 'stock'>,
): boolean {
  return item.kind !== 'SERVICE' && Number(item.stock ?? 0) <= 0;
}

export type CartChange = {
  lines: CartLine[];
  refused?: { reason: 'not_enough_stock'; available: number };
};

/**
 * Add `quantity` of a product. A good cannot be sold beyond what is on hand — the server refuses
 * the whole sale when one line is short — so it is said at the counter, on the item, before the
 * cashier charges the customer.
 */
export function addToCart(
  lines: readonly CartLine[],
  item: CatalogueItem,
  quantity = 1,
  currency = '',
): CartChange {
  const existing = lines.find((line) => line.productId === item.id);
  const wanted = (existing?.quantity ?? 0) + quantity;
  if (item.kind !== 'SERVICE' && wanted > Number(item.stock ?? 0)) {
    return {
      lines: [...lines],
      refused: {
        reason: 'not_enough_stock',
        available: Number(item.stock ?? 0),
      },
    };
  }
  if (existing) {
    return {
      lines: lines.map((line) =>
        line.productId === item.id ? { ...line, quantity: wanted, price: unitPriceAt(line, wanted, currency) } : line,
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
        price: unitPriceAt(pricing, quantity, currency),
        quantity,
        taxRate: Number(item.taxRate) || 0,
        kind: item.kind,
        stock: Number(item.stock ?? 0),
      },
    ],
  };
}

/** Set a line's quantity; zero or less removes it. Bounded by stock for goods. */
export function setQuantity(
  lines: readonly CartLine[],
  productId: string,
  quantity: number,
  currency = '',
): CartChange {
  const line = lines.find((l) => l.productId === productId);
  if (!line) return { lines: [...lines] };
  const qty = Math.floor(Number(quantity) || 0);
  if (qty <= 0)
    return { lines: lines.filter((l) => l.productId !== productId) };
  if (line.kind !== 'SERVICE' && qty > line.stock) {
    return {
      lines: [...lines],
      refused: { reason: 'not_enough_stock', available: line.stock },
    };
  }
  return {
    lines: lines.map((l) =>
      l.productId === productId ? { ...l, quantity: qty, price: unitPriceAt(l, qty, currency) } : l,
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
  currency = '',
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
