import { ProjectsService } from './projects.service';
import { Project } from './entities/project.entity';
import { ProjectTask } from './entities/project-task.entity';
import { Timesheet } from './entities/timesheet.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * A project with booked hours is closed, not deleted.
 *
 * Part of the record-lifecycle audit (docs/CICLO_DE_VIDA_DE_REGISTROS.md): a record nothing
 * depends on can be deleted; a used one is deactivated, closed, cancelled or retired; a posted one
 * is reversed. This `remove()` used to be a bare `repository.delete()`.
 */
describeWithDb('project lifecycle', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'project lifecycle');
  });

  afterAll(async () => {
    await db?.close();
    await dropTestOrganization(db?.admin, organizationId);
  });

  it('a project with booked hours is closed, not deleted', async () => {
    const projects = new ProjectsService(
      db.uow.getRepository(Project),
      db.uow.getRepository(ProjectTask),
      db.uow.getRepository(Timesheet),
    );
    const [used, unused] = [await newId(db.admin), await newId(db.admin)];
    for (const id of [used, unused]) {
      await db.admin.query(`INSERT INTO projects (id, organization_id, name) VALUES ($1, $2, 'Implantación')`, [
        id,
        organizationId,
      ]);
    }
    await db.admin.query(
      `INSERT INTO timesheets (organization_id, project_id, user_id, date, hours) VALUES ($1, $2, $3, '2026-09-01', 6)`,
      [organizationId, used, await newId(db.admin)],
    );

    await expect(db.asTenant(organizationId, () => projects.removeProject(used, organizationId))).rejects.toMatchObject({
      code: 'DELETE_BLOCKED',
      messageKey: 'projects.project_in_use_close_instead',
      params: { dependents: [{ label: 'common.dependents.timesheets', count: 1 }] },
    });
    await expect(db.asTenant(organizationId, () => projects.removeProject(unused, organizationId))).resolves.toBeUndefined();
  });
});
