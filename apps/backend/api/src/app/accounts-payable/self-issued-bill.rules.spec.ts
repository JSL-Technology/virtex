import { TaxpayerType } from '../markets';
import { assertSelfIssuedBill, withStatedTax, type SelfIssuedBillFacts, type SelfIssuedBillSupplier } from './self-issued-bill.rules';

/**
 * What a purchase has to be for the company to back it with a document of its own (QA-01), refused
 * with what to correct while the bill is still a draft: the DGII's schema would refuse the document
 * later, with a number spent.
 */
describe('assertSelfIssuedBill', () => {
  const informal: SelfIssuedBillSupplier = {
    name: 'José Ramírez',
    taxId: '001-1391820-5',
    documentType: 'CEDULA',
    documentCountry: 'DO',
    country: 'DO',
    taxpayerType: TaxpayerType.INDIVIDUAL,
  };
  const rnc = (taxId: string): SelfIssuedBillSupplier => ({ ...informal, taxId, documentType: 'RNC' });
  const abroad: SelfIssuedBillSupplier = { name: 'Cloud Inc', taxId: '98-7654321', country: 'US', taxpayerType: null };

  const facts = (overrides: Partial<SelfIssuedBillFacts> = {}): SelfIssuedBillFacts => ({
    documentType: 'E41',
    lines: [
      { product: 'Reparación', total: 1000, taxRate: 0.18, nature: 'SERVICES' },
      { product: 'Tubería', total: 500, taxRate: 0, nature: 'GOODS' },
    ],
    taxAmount: 180,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    goodsAmount: 500,
    servicesAmount: 1000,
    ...overrides,
  });
  const exempt = (documentType: string, overrides: Partial<SelfIssuedBillFacts> = {}) =>
    facts({ documentType, lines: [{ product: 'Peaje', total: 100, taxRate: 0, nature: 'SERVICES' }], taxAmount: 0, goodsAmount: 0, servicesAmount: 100, ...overrides });
  const refusal = (bill: SelfIssuedBillFacts, supplier: SelfIssuedBillSupplier, country = 'DO') => {
    try {
      assertSelfIssuedBill(country, bill, supplier);
      return null;
    } catch (error) {
      return (error as { messageKey?: string }).messageKey;
    }
  };

  it('takes the purchase each document is for', () => {
    expect(assertSelfIssuedBill('DO', facts(), informal).code).toBe('E41');
    expect(assertSelfIssuedBill('DO', exempt('E43'), { name: 'Varios' }).code).toBe('E43');
    expect(assertSelfIssuedBill('DO', exempt('E47'), abroad).code).toBe('E47');
  });

  it('a foreign person with an RNC of their own (it starts with 5) can be the supplier of an E41; a company cannot', () => {
    expect(refusal(facts(), rnc('501234568'))).toBeNull();
    expect(refusal(facts(), rnc('130862346'))).toBe('accounts_payable.self_issued_document_supplier_personal_id');
    expect(refusal(facts(), { ...informal, taxId: null })).toBe('accounts_payable.self_issued_document_supplier_personal_id');
  });

  it('reads which document the supplier holds from the bill, not from the number (L-8c)', () => {
    const personal = 'accounts_payable.self_issued_document_supplier_personal_id';
    // Eleven digits that pass the cédula's check, frozen as another state's document or as none.
    expect(refusal(facts(), { ...informal, documentCountry: 'CO', documentType: 'NIT' })).toBe(personal);
    expect(refusal(facts(), { ...informal, documentType: null, documentCountry: null })).toBe(personal);
    // A number frozen as a cédula that is no valid cédula.
    expect(refusal(facts(), { ...informal, taxId: '501234568' })).toBe(personal);
  });

  it.each([TaxpayerType.COMPANY, TaxpayerType.WITHHOLDING_AGENT, TaxpayerType.GOVERNMENT])(
    'a supplier registered as %s issues its own comprobante',
    (taxpayerType) => expect(refusal(facts(), { ...informal, taxpayerType })).toBe('accounts_payable.self_issued_document_supplier_registered'),
  );

  it('the E41 is for a supplier at home and the E47 for one abroad', () => {
    expect(refusal(facts(), abroad)).toBe('accounts_payable.self_issued_document_supplier_abroad');
    expect(refusal(exempt('E47'), informal)).toBe('accounts_payable.self_issued_document_supplier_not_abroad');
    expect(refusal(exempt('E47'), { ...abroad, country: null })).toBe('accounts_payable.self_issued_document_supplier_not_abroad');
  });

  it('the number is drawn, never typed, and the document modifies no other', () => {
    expect(refusal(facts({ statedNumber: 'E410000000001' }), informal)).toBe('accounts_payable.self_issued_document_number_is_drawn');
    expect(refusal(facts({ modifiedNumber: 'E410000000001' }), informal)).toBe('accounts_payable.self_issued_document_modifies_nothing');
  });

  it('declares its tax line by line: every line states its rate, and the total is theirs', () => {
    expect(refusal(facts({ lines: [{ product: 'Sin tasa', total: 1500, nature: 'SERVICES' }], goodsAmount: 0, servicesAmount: 1500 }), informal))
      .toBe('accounts_payable.self_issued_document_line_rate_required');
    expect(refusal(facts({ taxAmount: 179.99 }), informal)).toBe('accounts_payable.self_issued_document_tax_is_computed');
    expect(refusal(facts({ goodsAmount: 1500, servicesAmount: 0 }), informal)).toBe('accounts_payable.self_issued_document_split_by_line');
  });

  it.each(['E43', 'E47'])('the %s is exempt by definition', (type) => {
    const supplier = type === 'E47' ? abroad : informal;
    expect(refusal({ ...facts({ documentType: type }) }, supplier)).toBe('accounts_payable.self_issued_document_exempt');
  });

  it.each(['exciseAmount', 'otherTaxes', 'serviceCharge'] as const)('carries no %s: the document has no line to declare it on', (levy) => {
    expect(refusal(facts({ [levy]: 10 }), informal)).toBe('accounts_payable.self_issued_document_other_levies');
  });

  it('is refused for a type, or a market, without such a document', () => {
    expect(refusal(facts({ documentType: 'E31' }), informal)).toBe('einvoicing.self_issued_document_not_offered');
    expect(refusal(facts(), informal, 'US')).toBe('einvoicing.self_issued_document_not_offered');
  });
});

/** A pre-printed purchase was entered with its ITBIS as a total; the e-CF that replaces it needs it per line (R-03). */
describe('withStatedTax', () => {
  const lines = (...rows: Array<[number, (number | null)?]>) => rows.map(([total, taxRate]) => ({ total, taxRate }));
  const taxed = (rows: Array<[number, (number | null)?]>, tax: number) =>
    withStatedTax(lines(...rows), tax, 'DOP').map((line) => [line.taxRate ?? null, line.taxAmount]);

  it('states the one rate that yields the bill’s tax', () => {
    expect(taxed([[1000], [500]], 270)).toEqual([[0.18, 180], [0.18, 90]]);
  });

  it('divides the bill’s own figure where each line’s rounding would lose a cent of it', () => {
    // 33.33 × 16 % = 5.33 on every line, 15.99 in all; the bill charged 16.00 on its 100.00.
    expect(taxed([[33.33], [33.33], [33.34]], 16)).toEqual([[0.16, 5.33], [0.16, 5.33], [0.16, 5.34]]);
  });

  it('is exempt where the bill charges no tax, keeping a rate a line did state', () => {
    expect(taxed([[1000], [500, 0]], 0)).toEqual([[0, 0], [0, 0]]);
  });

  it('guesses nothing: a tax no single rate explains, or lines half stated, stay as they were', () => {
    expect(taxed([[1000], [0.05]], 90.01)).toEqual([[null, 0], [null, 0]]);
    expect(taxed([[1000, 0.18], [500]], 180)).toEqual([[0.18, 180], [null, 0]]);
    expect(taxed([[0]], 18)).toEqual([[null, 0]]);
  });
});
