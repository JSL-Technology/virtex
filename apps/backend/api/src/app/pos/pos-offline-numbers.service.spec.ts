import { PosShift } from './entities/pos-shift.entity';
import { PosOfflineNumber } from './entities/pos-offline-number.entity';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';

/**
 * The comprobantes a till keeps for offline sales are reserved only while the company can issue
 * them at all: a number printed offline that the server must refuse when the sale arrives is a
 * receipt in the customer's hands with no sale behind it (audit 2026-12-13, F-06, with INV-02).
 */
describe('PosOfflineNumbersService.reserve', () => {
  type Company = { country: string; taxId: string | null; fiscalProfile?: Record<string, string> };

  const build = (company: Company) => {
    let sequence = 700;
    const reserveTillReceiptNumbers = jest.fn(async ({ count }: { count: number }) =>
      Array.from({ length: Math.max(0, count) }, () => {
        sequence += 1;
        return { fiscalNumber: `B02${String(sequence).padStart(8, '0')}`, documentType: 'B02', sequence, series: 'B02', expiresAt: '2027-12-31' };
      }),
    );
    const inserted: Array<Record<string, unknown>> = [];
    const manager: any = {
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === PosShift) return { id: 'shift-1', branchId: null };
        // The company's row, told by the entity's name: the entity is the organizations module's own.
        if ((entity as { name?: string })?.name === 'Organization') {
          return { id: 'org-1', country: company.country, taxId: company.taxId, taxpayerKind: 'company', legalName: 'QA-Tienda', fiscalProfile: company.fiscalProfile ?? {}, timezone: 'America/Santo_Domingo' };
        }
        return null;
      }),
      // The terminal holds nothing yet.
      createQueryBuilder: jest.fn(() => {
        const query: Record<string, jest.Mock> = { getCount: jest.fn(async () => 0) };
        for (const step of ['where', 'andWhere']) query[step] = jest.fn(() => query);
        return query;
      }),
      insert: jest.fn(async (_entity: unknown, rows: Array<Record<string, unknown>>) => {
        inserted.push(...rows);
      }),
      find: jest.fn(async (entity: unknown) => (entity === PosOfflineNumber ? inserted : [])),
    };
    const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager };
    const numbering: any = { forCountry: jest.fn(() => ({ reserveTillReceiptNumbers, tillReceiptType: (_buyer: string, kind: string) => (kind === 'TRADITIONAL' ? 'B02' : 'E32') })) };
    const contingencies: any = { paperIssuing: jest.fn(async () => ({ declarationRequired: false, covered: true, coveredUntil: null })) };
    // A company that lets no till sign: it keeps the pre-printed numbers only.
    const policies: any = {
      policyOf: jest.fn(async () => ({ signingEnabled: false, paperReserve: 5, consumerReserve: 0, taxpayerReserve: 0 })),
      countryOf: jest.fn(async () => company.country),
    };
    const kits: any = { supports: jest.fn(() => false) };
    return { service: new PosOfflineNumbersService(dataSource, numbering, contingencies, policies, kits, {} as never), reserveTillReceiptNumbers, manager };
  };

  it('reserves the pre-printed numbers of a company that can issue them', async () => {
    const { service, reserveTillReceiptNumbers } = build({ country: 'DO', taxId: '130456781', fiscalProfile: { tipoIngreso: '01' } });
    const view = await service.reserve('org-1', 'cashier-1', { terminalId: 'QA-OFF', count: 2 });
    expect(view.numbers.map((number) => number.fiscalNumber)).toEqual(['B0200000701', 'B0200000702']);
    expect(reserveTillReceiptNumbers).toHaveBeenCalledWith(expect.objectContaining({ documentType: 'B02', count: 2 }));
  });

  it('reserves none while the company has not answered what every comprobante declares', async () => {
    const { service, reserveTillReceiptNumbers, manager } = build({ country: 'DO', taxId: '130456781' });
    await expect(service.reserve('org-1', 'cashier-1', { terminalId: 'QA-OFF', count: 2 })).rejects.toMatchObject({ messageKey: 'pos.offline_numbers_unavailable' });
    expect(reserveTillReceiptNumbers).not.toHaveBeenCalled();
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('reserves none for a company with no tax identifier', async () => {
    const { service, reserveTillReceiptNumbers } = build({ country: 'DO', taxId: null, fiscalProfile: { tipoIngreso: '01' } });
    await expect(service.reserve('org-1', 'cashier-1', { terminalId: 'QA-OFF', count: 2 })).rejects.toMatchObject({ messageKey: 'pos.offline_numbers_unavailable' });
    expect(reserveTillReceiptNumbers).not.toHaveBeenCalled();
  });
});
