import { ManufacturingService } from './manufacturing.service';
import { ProductionOrder } from './entities/production-order.entity';
import { BillOfMaterial } from './entities/bill-of-material.entity';
import { BillOfMaterialItem } from './entities/bill-of-material-item.entity';
import { WorkCenter } from './entities/work-center.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  deleteTestOrganizations,
  newId,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * A production order is deleted only while it is a plan.
 *
 * Part of the record-lifecycle audit (docs/CICLO_DE_VIDA_DE_REGISTROS.md): a record nothing
 * depends on can be deleted; a used one is deactivated, closed, cancelled or retired; a posted one
 * is reversed. This `remove()` used to be a bare `repository.delete()`.
 */
describeWithDb('production order lifecycle', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'production order lifecycle');
  });

  afterAll(async () => {
    // Every company first, then the data source once: closed first, it deleted nothing, and the
    // company stayed in the database run after run (F-31).
    await deleteTestOrganizations(db?.admin, organizationId);
    await db?.close();
  });

  it('a production order is deleted only while it is a plan', async () => {
    const manufacturing = new ManufacturingService(
      db.uow.getRepository(ProductionOrder),
      db.uow.getRepository(BillOfMaterial),
      db.uow.getRepository(BillOfMaterialItem),
      db.uow.getRepository(WorkCenter),
    );
    const product = await newId(db.admin);
    await db.admin.query(`INSERT INTO products (id, organization_id, name) VALUES ($1, $2, 'Mesa')`, [
      product,
      organizationId,
    ]);
    const [planned, released] = [await newId(db.admin), await newId(db.admin)];
    for (const [id, status] of [
      [planned, 'PLANNED'],
      [released, 'RELEASED'],
    ]) {
      await db.admin.query(
        `INSERT INTO production_orders (id, organization_id, "orderNumber", "quantityPlanned", product_id, status)
         VALUES ($1, $2, $3, 10, $4, $5)`,
        [id, organizationId, `OP-${id.slice(0, 8)}`, product, status],
      );
    }

    await expect(db.asTenant(organizationId, () => manufacturing.removeOrder(released, organizationId))).rejects.toMatchObject({
      messageKey: 'manufacturing.order_started_cancel_instead',
    });
    await expect(db.asTenant(organizationId, () => manufacturing.removeOrder(planned, organizationId))).resolves.toBeUndefined();
  });
});
