import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { PosSale } from './entities/pos-sale.entity';
import { PosService } from './pos.service';

/**
 * A return is rung on a later shift than its sale: the till finds the sale by the comprobante
 * printed on its ticket (audit 2026-12-10, #18). Exact, tenant-scoped, any shift.
 */
describeWithDb('Finding a till sale by its comprobante, against the real schema', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let organizationId: string;
  let otherOrganizationId: string;
  let service: PosService;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Búsqueda NCF');
    otherOrganizationId = await createTestOrganization(db.admin, 'Otra empresa');
    const insert = (org: string, fiscalNumber: string) =>
      db.admin.query(
        `INSERT INTO pos_sales (organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, payments,
                                amount_tendered, change_due, fiscal_number, fiscal_document_type)
         VALUES ($1, 'QA-T1', '[]', 100, 18, 118, 'cash', 'PAID', '[{"method":"cash","amount":118}]', 118, 0, $2, 'E32')`,
        [org, fiscalNumber],
      );
    await insert(organizationId, 'E320000000777');
    await insert(otherOrganizationId, 'E320000000888');
    const none = {} as never;
    service = new PosService(none, db.uow.getRepository(PosSale), none, db.uow, none, none, none, none, none, none, none, none, none, none, none);
  });

  afterAll(async () => {
    // The other tenant first: dropping the last one closes the data source.
    await deleteTestOrganizations(db.admin, otherOrganizationId);
    await dropTestOrganization(db.admin, organizationId);
  });

  it('finds the sale whatever the shift, typed in either case and with spaces around it', () =>
    db.asTenant(organizationId, async () => {
      const found = await service.listSales(organizationId, undefined, { fiscalNumber: ' e320000000777 ' });
      expect(found.map((sale) => sale.fiscalNumber)).toEqual(['E320000000777']);
    }));

  it('never another company’s sale, and nothing for a number no sale carries', () =>
    db.asTenant(organizationId, async () => {
      expect(await service.listSales(organizationId, undefined, { fiscalNumber: 'E320000000888' })).toEqual([]);
      expect(await service.listSales(organizationId, undefined, { fiscalNumber: 'E320000000999' })).toEqual([]);
    }));

  it('refuses what is not a comprobante instead of searching for it', () =>
    db.asTenant(organizationId, async () => {
      await expect(service.listSales(organizationId, undefined, { fiscalNumber: "1' OR '1'='1" })).rejects.toThrow();
      await expect(service.listSales(organizationId, undefined, { fiscalNumber: '' })).rejects.toThrow();
    }));

  afterAll(() => db?.close());
});
