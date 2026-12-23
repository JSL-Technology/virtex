import { Pipe, PipeTransform } from '@angular/core';
import { asDestination } from '@virtex/shared/types';
import type { Destination, RecordDestinationType } from '@virtex/shared/types';

/** The ledger's own names for a source, where they are not the catalogue's. */
const LEDGER_NAMES: Readonly<Record<string, RecordDestinationType>> = {
  vendor_bill_void: 'vendor_bill',
  purchase_order_receipt: 'goods_receipt',
  product_opening: 'product',
};

/**
 * The document behind a stock movement, by the `sourceType` the ledger records. The kardex and a lot's
 * trace link through it; a source with no screen of its own reads as plain text.
 */
export function stockSource(sourceType: string | null | undefined, sourceId: string | null | undefined): Destination | null {
  return sourceType && sourceId ? asDestination(LEDGER_NAMES[sourceType] ?? sourceType, sourceId) : null;
}

/** `row.sourceType | stockSource: row.sourceId`, for `[appRecordLink]`: pure, so each row keeps its link. */
@Pipe({ name: 'stockSource', standalone: true })
export class StockSourcePipe implements PipeTransform {
  transform = stockSource;
}
