import { SupplyChainService } from './supply-chain.service';
import { Warehouse } from './entities/warehouse.entity';
import { BinLocation } from './entities/bin-location.entity';
import { LandedCost } from './entities/landed-cost.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  deleteTestOrganizations,
  newId,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * A warehouse that holds locations or stock is deactivated, not deleted.
 *
 * Part of the record-lifecycle audit (docs/CICLO_DE_VIDA_DE_REGISTROS.md): a record nothing
 * depends on can be deleted; a used one is deactivated, closed, cancelled or retired; a posted one
 * is reversed. This `remove()` used to be a bare `repository.delete()`.
 */
describeWithDb('warehouse lifecycle', () => {
  jest.setTimeout(120_000);

  // The service runs as the application, RLS on, in the company's unit of work; the fixtures are
  // written by the administrator (AUDIT-005).
  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'warehouse lifecycle');
  });

  afterAll(async () => {
    // Every company first, then the data source once: closed first, it deleted nothing, and the
    // company stayed in the database run after run (F-31).
    await deleteTestOrganizations(db?.admin, organizationId);
    await db?.close();
  });

  it('a warehouse with locations is deactivated, not deleted', async () => {
    const supply = new SupplyChainService(
      db.uow.getRepository(Warehouse),
      db.uow.getRepository(BinLocation),
      db.uow.getRepository(LandedCost),
    );
    const warehouse = await newId(db.admin);
    await db.admin.query(`INSERT INTO warehouses (id, organization_id, name) VALUES ($1, $2, 'Central')`, [
      warehouse,
      organizationId,
    ]);
    await db.admin.query(
      `INSERT INTO bin_locations (organization_id, warehouse_id, code) VALUES ($1, $2, 'A-01')`,
      [organizationId, warehouse],
    );
    await expect(db.asTenant(organizationId, () => supply.removeWarehouse(warehouse, organizationId))).rejects.toMatchObject({
      messageKey: 'supply_chain.warehouse_in_use_deactivate_instead',
    });
  });
});
