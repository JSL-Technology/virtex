import { PayrollConceptService } from './services/payroll-concept.service';
import { PayrollConcept } from './entities/payroll-concept.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  deleteTestOrganizations,
  newId,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * A payroll concept that has been used stays, deactivated.
 *
 * Part of the record-lifecycle audit (docs/CICLO_DE_VIDA_DE_REGISTROS.md): a record nothing
 * depends on can be deleted; a used one is deactivated, closed, cancelled or retired; a posted one
 * is reversed. This `remove()` used to be a bare `repository.delete()`.
 */
describeWithDb('payroll concept lifecycle', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'payroll concept lifecycle');
  });

  afterAll(async () => {
    // Every company first, then the data source once: closed first, it deleted nothing, and the
    // company stayed in the database run after run (F-31).
    await deleteTestOrganizations(db?.admin, organizationId);
    await db?.close();
  });

  it('a payroll concept that has been used stays, deactivated', async () => {
    const concepts = new PayrollConceptService(db.uow.getRepository(PayrollConcept));
    const [concept, run, employee] = [await newId(db.admin), await newId(db.admin), await newId(db.admin)];
    await db.admin.query(
      `INSERT INTO payroll_concepts (id, organization_id, code, name, type) VALUES ($1, $2, 'BONO', 'Bono', 'EARNING')`,
      [concept, organizationId],
    );
    await db.admin.query(
      `INSERT INTO employees (id, organization_id, first_name, last_name, email) VALUES ($1, $2, 'Ana', 'Pérez', $3)`,
      [employee, organizationId, `ana-${employee}@ejemplo.test`],
    );
    await db.admin.query(
      `INSERT INTO payroll_runs (id, organization_id, name, country_code, period_year, period_month, period_start, period_end, pay_date, currency_code)
       VALUES ($1, $2, 'Septiembre', 'DO', 2026, 9, '2026-09-01', '2026-09-30', '2026-09-30', 'DOP')`,
      [run, organizationId],
    );
    await db.admin.query(
      `INSERT INTO payroll_inputs (organization_id, run_id, employee_id, concept_code) VALUES ($1, $2, $3, 'BONO')`,
      [organizationId, run, employee],
    );
    await expect(db.asTenant(organizationId, () => concepts.remove(concept, organizationId))).rejects.toMatchObject({
      messageKey: 'payroll.concept_in_use_deactivate_instead',
    });
  });
});
