/**
 * Where the document behind a stock movement opens, by the `sourceType` the ledger records. The
 * kardex and a lot's trace link through it; a type with no screen of its own reads as plain text.
 */
const SOURCE_ROUTES: Record<string, (id: string) => string> = {
  invoice: (id) => `/invoices/${id}`,
  credit_note: (id) => `/invoices/${id}`,
  vendor_bill: (id) => `/accounts-payable/${id}`,
  vendor_bill_void: (id) => `/accounts-payable/${id}`,
  purchase_order_receipt: (id) => `/purchasing/receipts/${id}`,
  inventory_adjustment: (id) => `/inventory/adjustments/${id}`,
  stock_transfer: (id) => `/inventory/transfers/${id}`,
  product_opening: (id) => `/inventory/products/${id}/edit`,
};

export function stockSourceLink(sourceType: string | null | undefined, sourceId: string | null | undefined): string | null {
  if (!sourceType || !sourceId) return null;
  const route = SOURCE_ROUTES[sourceType];
  return route ? route(sourceId) : null;
}
