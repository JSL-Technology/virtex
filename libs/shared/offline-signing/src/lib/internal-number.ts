/**
 * The number a till sale's or return's document has in the company's own records, from its id: twenty
 * letters and digits, the most a regime admits (DO: `NumeroFacturaInterna`). The till that signs a
 * sale by itself chooses the sale's id, so the document names the record the server will keep.
 */
export function internalNumberOf(id: string): string {
  return id.replace(/-/g, '').slice(0, 20).toUpperCase();
}
