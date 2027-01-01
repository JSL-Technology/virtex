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
      taxpayerKind: 'individual',
      city: 'Miami',
      stateOrProvince: 'FL',
      postalCode: '33101',
      country: 'us',
      ...overrides,
    });

  it('freezes the number with its document, the kind of party it is, and where the buyer is', () => {
    // The kind and the whole address are frozen too (L-8b2): the builders read the document, and a
    // document re-sent after the customer moved names the buyer where the sale was.
    expect(buyerSnapshotOf(customer())).toEqual({
      customerName: 'Acme Imports LLC',
      customerAddress: '100 Main St',
      customerCity: 'Miami',
      customerStateOrProvince: 'FL',
      customerPostalCode: '33101',
      customerTaxId: 'X1234567',
      customerTaxIdType: 'PASSPORT',
      customerTaxIdCountry: 'XX',
      customerTaxpayerKind: 'individual',
      customerCountry: 'US',
      // What the buyer answered its market (L-8b3b): nothing is asked in the United States.
      customerFiscalProfile: {},
    });
  });

  it('freezes the answer the buyer gave its market, a copy the customer can no longer change', () => {
    const answers = { condicionIva: '1' };
    const frozen = buyerSnapshotOf(customer({ country: 'AR', fiscalProfile: answers }));
    answers.condicionIva = '5';
    expect(frozen.customerFiscalProfile).toEqual({ condicionIva: '1' });
    expect(buyerSnapshotFrom(frozen).customerFiscalProfile).toEqual({ condicionIva: '1' });
  });

  it('a customer without a number names no document, and a country that is not a code is none', () => {
    // A number and its document, or neither (`CK_customers_identity_document`, L-8a).
    const anonymous = buyerSnapshotOf(
      customer({
        taxId: null,
        identityDocumentTypeCode: null,
        identityDocumentCountry: null,
        taxpayerKind: null,
        country: 'Estados Unidos',
      }),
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
