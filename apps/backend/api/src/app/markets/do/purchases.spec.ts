import { checkReceivedNcf, purchases } from './purchases';
import { taxes } from './taxes';

describe('checkReceivedNcf', () => {
  it('accepts the two shapes the DGII issues, however they were typed', () => {
    expect(checkReceivedNcf('b0100000123')).toMatchObject({ ok: true, ncf: { normalized: 'B0100000123', type: 'B01', electronic: false } });
    expect(checkReceivedNcf('E31 0000 000 123')).toMatchObject({ ok: true, ncf: { normalized: 'E310000000123', type: 'E31', electronic: true } });
  });

  it('refuses a malformed number and a type the DGII does not define', () => {
    expect(checkReceivedNcf('B010000012')).toMatchObject({ ok: false, error: 'format' });
    expect(checkReceivedNcf('E3100000001')).toMatchObject({ ok: false, error: 'format' }); // an E with eight digits
    expect(checkReceivedNcf('B9900000001')).toMatchObject({ ok: false, error: 'unknown_type' });
  });

  it('warns about what is valid but unusual on a purchase', () => {
    expect(checkReceivedNcf('B0200000001')).toMatchObject({ ok: true, ncf: { warnings: ['no_tax_credit'] } });
    expect(checkReceivedNcf('B0400000001')).toMatchObject({ ok: true, ncf: { warnings: ['credit_note_on_bill'] } });
  });

  it('knows which comprobantes need no supplier RNC: minor expenses and payments abroad', () => {
    for (const ncf of ['B1300000001', 'E430000000001', 'B1700000001', 'E470000000001']) {
      expect(checkReceivedNcf(ncf)).toMatchObject({ ok: true, ncf: { requiresSupplierTaxId: false, selfIssued: true } });
    }
    expect(checkReceivedNcf('B1100000001')).toMatchObject({ ok: true, ncf: { requiresSupplierTaxId: true, selfIssued: true } });
    expect(checkReceivedNcf('B0100000001')).toMatchObject({ ok: true, ncf: { requiresSupplierTaxId: true, selfIssued: false } });
  });
});

describe('the kind of income a withholding settles (606, column 17; IR-17)', () => {
  const settled = (code: string, answers: Record<string, string> = {}) => purchases.answersFromWithholding?.([code], answers);

  it('is fees, rent or technical services, each by the regime that withheld', () => {
    expect(settled('DO-ISR-15-SERV-PF')).toEqual({ isrRetentionType: '02' });
    expect(settled('DO-ISR-10-SERV-PF')).toEqual({ isrRetentionType: '02' });
    for (const code of ['DO-ISR-10-ALQ-INM-PF', 'DO-ISR-15-ALQ-INM-PF', 'DO-ISR-10-ALQ-MUE-PF', 'DO-ISR-15-ALQ-MUE-PF']) {
      expect(settled(code)).toEqual({ isrRetentionType: '01' });
    }
    // «Otras rentas (rentas presuntas)»: box 17 of the IR-17.
    expect(settled('DO-ISR-2-TEC-PF')).toEqual({ isrRetentionType: '04' });
    expect(settled('DO-ISR-3-TEC-PF')).toEqual({ isrRetentionType: '04' });
  });

  it('reads the kind of service stated, or rent from how the purchase was classified', () => {
    expect(purchases.withholdingServiceCategoryOf?.({ withholdingServiceCategory: 'TECHNICAL', purchaseCategory: '03' })).toBe('TECHNICAL');
    expect(purchases.withholdingServiceCategoryOf?.({ purchaseCategory: '03' })).toBe('PROPERTY_RENTAL');
    expect(purchases.withholdingServiceCategoryOf?.({ purchaseCategory: '02' })).toBeNull();
  });

  it('is the State\'s own kind for its 5 %, and is left to be asked where the rule does not say', () => {
    expect(settled('DO-ISR-5-ESTADO')).toEqual({ isrRetentionType: '07' });
    expect(settled('DO-ISR-15-ESTADO-PF-NO-REG')).toEqual({});
    expect(settled('DO-ITBIS-100-PF')).toEqual({});
  });

  it('only answers with codes the authority lists, for regimes that exist', () => {
    const field = purchases.fiscalAttributes.find((entry) => entry.key === 'isrRetentionType');
    const codes = field?.options?.map((option) => option.code);
    for (const regime of taxes.withholding.regimes) {
      const answer = settled(regime.code)?.['isrRetentionType'];
      if (answer !== undefined) {
        expect(regime.kind).toBe('INCOME');
        expect(codes).toContain(answer);
      }
    }
  });
});
