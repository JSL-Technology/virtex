import {
  assertGratuitousDocumentType,
  assertGratuitousRequest,
  assertGratuitousValueFloor,
  gratuitousTermsFor,
  NO_WITHHOLDING,
} from './gratuitous-transfer';
import type { CreateInvoiceDto } from './dto/create-invoice.dto';
import { PaymentMethod } from './entities/invoice.entity';

/** The rules of a delivery free of charge (audit 2026-12-13, F-07). */
describe('gratuitous transfer rules', () => {
  describe('gratuitousTermsFor', () => {
    it('is null for a sale, whatever the market', () => {
      expect(gratuitousTermsFor('ONEROUS', 'DO')).toBeNull();
      expect(gratuitousTermsFor(undefined, 'DO')).toBeNull();
      expect(gratuitousTermsFor(null, null)).toBeNull();
    });

    it('returns the market terms where the market states them', () => {
      const terms = gratuitousTermsFor('GRATUITOUS', 'DO');
      expect(terms).toMatchObject({ documentTypes: ['E32', 'B02'], taxable: true, valueFloor: 'COST' });
      expect(terms?.legalBasis).toContain('11-92');
    });

    it('refuses a gift where the market states nothing, rather than guess', () => {
      expect(() => gratuitousTermsFor('GRATUITOUS', 'US')).toThrow(
        expect.objectContaining({ messageKey: 'invoices.gratuitous.not_offered' }),
      );
      expect(() => gratuitousTermsFor('GRATUITOUS', null)).toThrow(
        expect.objectContaining({ messageKey: 'invoices.gratuitous.not_offered' }),
      );
    });
  });

  describe('assertGratuitousRequest', () => {
    const base = { lineItems: [{ description: 'Muestra', quantity: 1, unitPrice: 100 }] } as unknown as CreateInvoiceDto;
    const refuses = (patch: Record<string, unknown>, key: string) =>
      expect(() => assertGratuitousRequest({ ...base, ...patch } as CreateInvoiceDto)).toThrow(
        expect.objectContaining({ messageKey: key }),
      );

    it('accepts a plain request', () => {
      expect(() => assertGratuitousRequest(base)).not.toThrow();
    });

    it.each([
      [{ taxWithholdingRate: 30 }],
      [{ incomeTaxWithholdingRate: 10 }],
      [{ withholdingOverrideReason: 'motivo' }],
    ])('refuses a withholding (%j)', (patch) => refuses(patch, 'invoices.gratuitous.carries_withholding'));

    it('refuses a service charge', () => refuses({ serviceChargeRate: 10 }, 'invoices.gratuitous.carries_service_charge'));

    it('refuses a document discount and a line discount', () => {
      refuses({ documentDiscountRate: 5 }, 'invoices.gratuitous.carries_discount');
      refuses(
        { lineItems: [{ description: 'Muestra', quantity: 1, unitPrice: 100, discountRate: 10 }] },
        'invoices.gratuitous.carries_discount',
      );
    });

    it('refuses a payment method, by enum or by code', () => {
      refuses({ paymentMethod: PaymentMethod.CASH }, 'invoices.gratuitous.carries_payment_method');
      refuses({ paymentMethodCode: '01' }, 'invoices.gratuitous.carries_payment_method');
    });
  });

  describe('assertGratuitousDocumentType', () => {
    const terms = gratuitousTermsFor('GRATUITOUS', 'DO')!;

    it('accepts the consumer types the market names', () => {
      expect(() => assertGratuitousDocumentType(terms, 'E32')).not.toThrow();
      expect(() => assertGratuitousDocumentType(terms, 'B02')).not.toThrow();
    });

    it.each(['E31', 'B01', null])('refuses %s', (type) => {
      expect(() => assertGratuitousDocumentType(terms, type)).toThrow(
        expect.objectContaining({ messageKey: 'invoices.gratuitous.document_type_not_allowed' }),
      );
    });
  });

  describe('assertGratuitousValueFloor', () => {
    const terms = gratuitousTermsFor('GRATUITOUS', 'DO')!;
    const line = { description: 'Muestra', quantity: 2, taxableBase: 200, unitCost: 100 };

    it('accepts a value equal to the cost', () => {
      expect(() => assertGratuitousValueFloor(terms, [line], 1, 'DOP')).not.toThrow();
    });

    it('refuses a value below the cost relieved from stock, naming the line and the law', () => {
      expect(() => assertGratuitousValueFloor(terms, [{ ...line, taxableBase: 199.99 }], 1, 'DOP')).toThrow(
        expect.objectContaining({
          messageKey: 'invoices.gratuitous.value_below_cost',
          params: expect.objectContaining({ line: 'Muestra', value: 199.99, cost: 200, currency: 'DOP' }),
        }),
      );
    });

    it('compares in the books currency, at the document rate', () => {
      // USD 3.40 at 60 = DOP 204 ≥ DOP 200.
      expect(() => assertGratuitousValueFloor(terms, [{ ...line, taxableBase: 3.4 }], 60, 'DOP')).not.toThrow();
      // USD 3.30 at 60 = DOP 198 < DOP 200.
      expect(() => assertGratuitousValueFloor(terms, [{ ...line, taxableBase: 3.3 }], 60, 'DOP')).toThrow();
    });

    it('checks nothing where the market sets no floor', () => {
      expect(() =>
        assertGratuitousValueFloor({ ...terms, valueFloor: null }, [{ ...line, taxableBase: 0 }], 1, 'DOP'),
      ).not.toThrow();
    });
  });

  it('withholds nothing and cannot be mutated', () => {
    expect(NO_WITHHOLDING).toEqual({ taxWithholdingRate: 0, incomeTaxWithholdingRate: 0, regimeCodes: [], regimes: [] });
    expect(Object.isFrozen(NO_WITHHOLDING)).toBe(true);
  });
});
