import { toStockQuantity } from './unit-conversion.contract';

/**
 * Lots and serial numbers on documents (V4) — what any module that moves stock says about them.
 *
 * A document line of a product tracked by lot or serial states which lots it moves, in the
 * line's own unit (two boxes of lot A1). Inventory converts them to stock units with the factor
 * the line froze (INV-14) and hands them to the stock ledger, which:
 *
 * - on the way in, requires them — a receipt states the lot printed on the goods, and a new lot
 *   is created with the expiry it gives;
 * - on the way out, takes them if given and otherwise the lots that expire first (FEFO) — except
 *   for a serial number, which a document always names: the customer leaves with that unit;
 * - on a reversal (a credit note, a voided receipt), moves back exactly the lots the original
 *   document moved, when the document does not say otherwise.
 */
export interface DocumentLot {
  /** An existing lot, as the lot picker returns it. */
  lotId?: string | null;
  /** The code printed on the goods: the manufacturer's lot, or the serial number. */
  code?: string | null;
  /** In the document line's unit. */
  quantity: number;
  /** `AAAA-MM-DD`, the last day it may be sold. On the way in, for a new lot. */
  expiryDate?: string | null;
  /** `AAAA-MM-DD`. On the way in, for a new lot. */
  manufacturedOn?: string | null;
}

/** A lot a movement moved, as the stock ledger reports it: in stock units, signed. */
export interface MovedLot {
  lotId: string;
  code: string;
  quantity: number;
  expiryDate: string | null;
  manufacturedOn: string | null;
}

/** At most this many lots on one document line; a serial-tracked line names one per unit. */
export const MAX_LOTS_PER_LINE = 500;

/**
 * A line's lots in stock units, for the stock ledger: each quantity times the line's factor. Null
 * or empty stays empty — the ledger then decides (FEFO, the reversal's own lots, or a refusal).
 */
export function lotsInStockUnits(
  lots: ReadonlyArray<DocumentLot> | null | undefined,
  factor: number | null | undefined,
): DocumentLot[] {
  if (!lots?.length) return [];
  return lots.map((lot) => ({
    lotId: lot.lotId ?? null,
    code: lot.code ?? null,
    quantity: toStockQuantity(Number(lot.quantity), factor),
    expiryDate: lot.expiryDate ? lot.expiryDate.slice(0, 10) : null,
    manufacturedOn: lot.manufacturedOn ? lot.manufacturedOn.slice(0, 10) : null,
  }));
}

/** The lots a document stores on its line: trimmed to what the ledger needs, dates as `AAAA-MM-DD`. */
export function normaliseDocumentLots(lots: ReadonlyArray<DocumentLot> | null | undefined): DocumentLot[] | null {
  if (!lots?.length) return null;
  return lots.map((lot) => {
    // A code of blanks is no code: the line then names its lot by id, or the ledger refuses it.
    const code = lot.code?.trim().toUpperCase();
    return {
      ...(lot.lotId ? { lotId: lot.lotId } : {}),
      ...(code ? { code } : {}),
      quantity: Number(lot.quantity),
      ...(lot.expiryDate ? { expiryDate: lot.expiryDate.slice(0, 10) } : {}),
      ...(lot.manufacturedOn ? { manufacturedOn: lot.manufacturedOn.slice(0, 10) } : {}),
    };
  });
}
