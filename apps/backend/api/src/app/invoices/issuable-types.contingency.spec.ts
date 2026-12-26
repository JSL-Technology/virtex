import { Invoice, InvoiceType } from './entities/invoice.entity';
import { InvoicesService } from './invoices.service';
import { invoicesServiceWith } from './testing/invoices-service';
import { unitOfWorkOver } from '../shared/tenancy/testing';

/**
 * What the issuing form offers a Dominican electronic issuer, with and without a declared
 * contingency (Decreto 587-24, arts. 40.2 and 42; Aviso 25-25).
 *
 * The service is built with only what `issuableTypes` reads: the market's real catalogue, and
 * stand-ins for the company's settings, its live ranges, its certificate and its contingency.
 */
describe('issuable types under the e-CF contingency rule (DO)', () => {
  const DO_SALES = ['B01', 'B02', 'B14', 'B15', 'B16', 'E31', 'E32', 'E44', 'E45', 'E46'];

  const serviceWith = (options: { mode?: 'BOTH' | 'ELECTRONIC' | 'TRADITIONAL'; paper: { declarationRequired: boolean; covered: boolean } }) => {
    const paperIssuing = jest.fn(async () => options.paper);
    const service = invoicesServiceWith({
      db: unitOfWorkOver(),
      // How the company issues: invoicing's own settings (ARQ-03), not the general row.
      invoicingSettings: { load: async () => ({ fiscalEmissionMode: options.mode ?? 'BOTH' }) },
      fiscalAdapterFactory: {
        forCountry: () => ({
          availableSalesTypes: () => DO_SALES.map((code) => ({ code, labelKey: `fiscal.do.${code}`, requiresBuyerTaxId: false })),
          liveTypes: async () => new Set(['B01', 'B02', 'E31', 'E32']),
          automaticTypes: (kind: string) => (kind === 'TRADITIONAL' ? ['B01', 'B02'] : ['E31', 'E32']),
        }),
      },
      signing: { isReadyToSign: async () => true },
      fiscalSubmissions: { handles: () => true, canTransmit: async () => true },
      contingencies: { paperIssuing },
    });
    return { service, paperIssuing };
  };
  const byCode = (types: Awaited<ReturnType<InvoicesService['issuableTypes']>>) =>
    Object.fromEntries(types.options.map((option) => [option.code, option]));

  it('without a declared contingency, a serie B is shown blocked for that reason, and e-CF comes first', async () => {
    const { service, paperIssuing } = serviceWith({ paper: { declarationRequired: true, covered: false } });
    const types = await service.issuableTypes('org-1', 'DO', '2026-12-10', undefined, 'branch-1');
    // Read through the caller's manager, never a second pooled connection (load probe, 2026-12-14).
    expect(paperIssuing).toHaveBeenCalledWith('org-1', 'branch-1', undefined, expect.anything());
    expect(byCode(types)['B01']).toMatchObject({ available: true, issuable: false, blockedBy: 'invoices.type_blocked.no_contingency' });
    expect(byCode(types)['E31']).toMatchObject({ issuable: true, blockedBy: null });
    expect(types.automaticKind).toBe('ELECTRONIC');
  });

  it('under one, the serie B is issuable and is what an invoice with no type chosen is issued as', async () => {
    const { service } = serviceWith({ paper: { declarationRequired: true, covered: true } });
    const types = await service.issuableTypes('org-1', 'DO', '2026-12-10');
    expect(byCode(types)['B01']).toMatchObject({ issuable: true, blockedBy: null });
    expect(types.automaticKind).toBe('TRADITIONAL');
  });

  it('a company that chose to issue electronically only is offered the serie B during a contingency, and only then', async () => {
    const outside = await serviceWith({ mode: 'ELECTRONIC', paper: { declarationRequired: true, covered: false } }).service.issuableTypes(
      'org-1',
      'DO',
      '2026-12-10',
    );
    expect(outside.options.some((option) => option.code.startsWith('B'))).toBe(false);

    const inside = await serviceWith({ mode: 'ELECTRONIC', paper: { declarationRequired: true, covered: true } }).service.issuableTypes(
      'org-1',
      'DO',
      '2026-12-10',
    );
    expect(byCode(inside)['B02']).toMatchObject({ issuable: true });
    expect(inside.automaticKind).toBe('TRADITIONAL');
  });

  it('a company not yet issuing electronically keeps issuing its serie B as before', async () => {
    const { service } = serviceWith({ paper: { declarationRequired: false, covered: true } });
    const types = await service.issuableTypes('org-1', 'DO', '2026-12-10');
    expect(byCode(types)['B01']).toMatchObject({ issuable: true, blockedBy: null });
  });

  it.each([
    ['outside a contingency, an electronic note', { declarationRequired: true, covered: false }, { emissionKind: 'ELECTRONIC' }],
    ['under one it declared, the pre-printed note first (R-03)', { declarationRequired: true, covered: true }, { preferTraditional: true }],
    ['not yet issuing electronically, the series of the invoice', { declarationRequired: false, covered: true }, { emissionKind: null }],
  ])('a note is numbered by what the company may issue: %s', async (_label, paper, emission) => {
    const { service } = serviceWith({ paper });
    const assignCreditNoteNumber = jest.fn(async (_context: Record<string, unknown>) => ({ fiscalNumber: 'X', documentType: 'X' }));
    Object.assign(service, {
      fiscalAdapterFactory: { ...(service as any).fiscalAdapterFactory, getAdapter: async () => ({ assignCreditNoteNumber }) },
      fiscalToday: async () => '2026-12-10',
      requireOriginal: async () => ({ fiscalNumber: 'E310000000001' }),
    });
    (service as any).contingencies.assertPaperAllowed = async () => undefined;
    const manager = { getRepository: () => ({ findOne: async () => ({ id: 'org-1', country: 'DO', taxId: '131234569' }) }) };
    await service.assignFiscalNumber({ type: InvoiceType.CREDIT_NOTE, branchId: 'branch-1' } as Invoice, null, 'org-1', manager as never);

    const { emissionKind, preferTraditional } = assignCreditNoteNumber.mock.calls[0][0];
    expect({ emissionKind, preferTraditional }).toEqual({ emissionKind: undefined, preferTraditional: undefined, ...emission });
  });
});
