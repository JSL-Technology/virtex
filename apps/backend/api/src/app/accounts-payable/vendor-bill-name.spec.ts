import type { VendorBill } from './entities/vendor-bill.entity';
import { vendorBillName } from './vendor-bill-name';

describe('how a bill is named to a person', () => {
  const bill = (overrides: Partial<VendorBill>) =>
    vendorBillName({ supplierFiscalNumber: null, supplierInvoiceNumber: null, date: '2026-12-12', currencyCode: 'USD', total: 200, ...overrides } as unknown as VendorBill);

  it('is the supplier’s comprobante, else the supplier’s own number', () => {
    expect(bill({ supplierFiscalNumber: 'B0100000001', supplierInvoiceNumber: 'INV-7' })).toBe('B0100000001');
    expect(bill({ supplierFiscalNumber: ' ', supplierInvoiceNumber: 'INV-7' })).toBe('INV-7');
  });

  it('is its date and total where it has no number, never the id of its row (QA-23)', () => {
    expect(bill({ id: '6f8b1c2a-1234-4abc-9def-0123456789ab' })).toBe('2026-12-12 · USD 200.00');
  });
});
