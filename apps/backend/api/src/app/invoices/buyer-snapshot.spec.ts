import { Customer } from '../customers/entities/customer.entity';
import { buyerSnapshotFrom, buyerSnapshotOf, isoCountry } from './buyer-snapshot';

/**
 * The buyer a document records travels with the kind of document their identifier is (QA-04): an
 * invoice froze the number alone, and a note copied the number alone, so a passport reached the
 * e-CF and the 607 as if it were an RNC.
 */
describe('the buyer a document records', () => {
  const customer = (overrides: Partial<Customer> = {}): Customer =>
    Object.assign(new Customer(), {
      companyName: 'Acme Imports LLC',
      address: '100 Main St',
      taxId: 'X1234567',
      identityDocumentTypeCode: 'PASSPORT',
      identityDocumentCountry: 'XX',
      country: 'us',
      ...overrides,
    });

  it('freezes the number with its kind, and where the buyer is', () => {
    expect(buyerSnapshotOf(customer())).toEqual({
      customerName: 'Acme Imports LLC',
      customerAddress: '100 Main St',
      customerTaxId: 'X1234567',
      customerTaxIdType: 'PASSPORT',
      customerTaxIdCountry: 'XX',
      customerCountry: 'US',
    });
  });

  it('a customer without a number names no document, and a country that is not a code is none', () => {
    // A number and its document, or neither (`CK_customers_identity_document`, L-8a).
    const anonymous = buyerSnapshotOf(
      customer({ taxId: null, identityDocumentTypeCode: null, identityDocumentCountry: null, country: 'Estados Unidos' }),
    );
    expect(anonymous).toMatchObject({ customerTaxId: null, customerTaxIdType: null, customerTaxIdCountry: null, customerCountry: null });
  });

  it('a note copies the buyer of the document it modifies, kind and all', () => {
    const invoice = buyerSnapshotOf(customer());
    expect(buyerSnapshotFrom(invoice)).toEqual(invoice);
  });

  it('reads two-letter codes only', () => {
    expect(isoCountry(' do ')).toBe('DO');
    expect(isoCountry('DOM')).toBeNull();
    expect(isoCountry(null)).toBeNull();
  });
});
