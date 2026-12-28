import {
  convertMass,
  gtinCandidates,
  looksLikeGs1,
  readGs1ElementString,
  readScaleLabel,
  type ScaleLabelLayout,
} from '@virtex/shared/types';
import type { CatalogueItem } from '../core/pos-api.service';
import { findByCode } from './cart';
import { roundQuantity } from '@virtex/shared/money';

/**
 * What a scan names, read the way the shop's devices write it (doc 15, V6):
 *
 * 1. A scale label (an EAN-13 under one of the company's prefixes): the product by its PLU, and
 *    the quantity — the weight converted to the product's unit, or the price over the unit price.
 * 2. A GS1 2D code (DataMatrix, GS1 QR) or GS1-128: the product by its GTIN, with the serial it
 *    carries (a serial product's line needs nothing more) and its expiry — an expired pack is
 *    refused at the counter, not sold.
 * 3. Anything else: an exact barcode or SKU, as always.
 *
 * Pure: the catalogue, the layouts and the day are given, so the rules are tested on their own.
 */
export type ScanResult =
  | { kind: 'item'; item: CatalogueItem; quantity?: number; serial?: string; lot?: string }
  | { kind: 'refused'; reason: ScanRefusal; params?: Record<string, unknown> }
  | { kind: 'unknown' };

export type ScanRefusal =
  | 'scale_label_unreadable'
  | 'scale_plu_unknown'
  | 'scale_label_not_weighed'
  | 'scale_label_no_price'
  | 'gs1_unknown_gtin'
  | 'gs1_expired';

/** A PLU as kept on the product: digits without leading zeros (`Product.scalePlu`). */
export function bareScalePlu(plu: string): string {
  return plu.replace(/^0+(?=\d)/, '');
}

export function resolveScan(
  code: string,
  catalogue: readonly CatalogueItem[],
  formats: ReadonlyArray<ScaleLabelLayout & { prefix?: string }>,
  today: Date = new Date(),
): ScanResult {
  const text = code.trim();
  if (!text) return { kind: 'unknown' };

  // An exact barcode wins: a shop that registered a 2x code as a product's own barcode means it.
  const exact = findByCode(catalogue, text);
  if (exact) return { kind: 'item', item: exact };

  for (const layout of formats) {
    const label = readScaleLabel(text, layout);
    if ('refused' in label) {
      if (label.refused === 'not_a_scale_label') continue;
      return { kind: 'refused', reason: 'scale_label_unreadable', params: { code: text } };
    }
    const { reading } = label;
    const plu = bareScalePlu(reading.plu);
    const item = catalogue.find((candidate) => candidate.scalePlu != null && bareScalePlu(candidate.scalePlu) === plu);
    if (!item) return { kind: 'refused', reason: 'scale_plu_unknown', params: { plu } };
    if (reading.value === 'WEIGHT') {
      const quantity = convertMass(reading.weight, reading.weightUnit, item.unitOfMeasure);
      if (quantity === null || !(quantity > 0)) {
        return { kind: 'refused', reason: 'scale_label_not_weighed', params: { name: item.name } };
      }
      return { kind: 'item', item, quantity: roundQuantity(quantity) };
    }
    const unitPrice = Number(item.cataloguePrice ?? item.price);
    if (!(unitPrice > 0) || !(reading.amount > 0)) {
      return { kind: 'refused', reason: 'scale_label_no_price', params: { name: item.name } };
    }
    return { kind: 'item', item, quantity: roundQuantity(reading.amount / unitPrice) };
  }

  if (looksLikeGs1(text)) {
    const gs1 = readGs1ElementString(text, today);
    if (gs1?.gtin) {
      const candidates = gtinCandidates(gs1.gtin);
      const item = catalogue.find((candidate) => candidate.barcode != null && candidates.includes(candidate.barcode));
      if (!item) return { kind: 'refused', reason: 'gs1_unknown_gtin', params: { gtin: gs1.gtin } };
      // The device's own calendar day: a pack that expires today is still sold today.
      const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      if (gs1.expiry && gs1.expiry < day) {
        return { kind: 'refused', reason: 'gs1_expired', params: { name: item.name, expiry: gs1.expiry } };
      }
      return {
        kind: 'item',
        item,
        ...(gs1.serial ? { serial: gs1.serial } : {}),
        ...(gs1.lot ? { lot: gs1.lot } : {}),
      };
    }
  }
  return { kind: 'unknown' };
}
