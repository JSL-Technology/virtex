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
    const assignTillReceiptNumber = jest.fn(async () => {
      sequence += 1;
      return { fiscalNumber: `B02${String(sequence).padStart(8, '0')}`, documentType: 'B02', sequence, series: 'B02', expiresAt: '2027-12-31' };
    });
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
      count: jest.fn(async () => 0),
      // Each draw runs in its own savepoint, on the same mock.
      transaction: jest.fn(async (cb: (inner: unknown) => unknown) => cb(manager)),
      insert: jest.fn(async (_entity: unknown, row: Record<string, unknown>) => {
        inserted.push(row);
      }),
      find: jest.fn(async (entity: unknown) => (entity === PosOfflineNumber ? inserted : [])),
    };
    const dataSource: any = { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)), manager };
    const numbering: any = { forCountry: jest.fn(() => ({ assignTillReceiptNumber })) };
    const contingencies: any = { paperIssuing: jest.fn(async () => ({ declarationRequired: false, covered: true, coveredUntil: null })) };
    return { service: new PosOfflineNumbersService(dataSource, numbering, contingencies), assignTillReceiptNumber, manager };
  };

  it('reserves the pre-printed numbers of a company that can issue them', async () => {
    const { service, assignTillReceiptNumber } = build({ country: 'DO', taxId: '130456781', fiscalProfile: { tipoIngreso: '01' } });
    const view = await service.reserve('org-1', 'cashier-1', 'QA-OFF', 2);
    expect(view.numbers.map((number) => number.fiscalNumber)).toEqual(['B0200000701', 'B0200000702']);
    expect(assignTillReceiptNumber).toHaveBeenCalledTimes(2);
  });

  it('reserves none while the company has not answered what every comprobante declares', async () => {
    const { service, assignTillReceiptNumber, manager } = build({ country: 'DO', taxId: '130456781' });
    await expect(service.reserve('org-1', 'cashier-1', 'QA-OFF', 2)).rejects.toMatchObject({ messageKey: 'pos.offline_numbers_unavailable' });
    expect(assignTillReceiptNumber).not.toHaveBeenCalled();
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('reserves none for a company with no tax identifier', async () => {
    const { service, assignTillReceiptNumber } = build({ country: 'DO', taxId: null, fiscalProfile: { tipoIngreso: '01' } });
    await expect(service.reserve('org-1', 'cashier-1', 'QA-OFF', 2)).rejects.toMatchObject({ messageKey: 'pos.offline_numbers_unavailable' });
    expect(assignTillReceiptNumber).not.toHaveBeenCalled();
  });
});
