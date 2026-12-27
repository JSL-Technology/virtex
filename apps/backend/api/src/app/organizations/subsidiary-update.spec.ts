import { Organization } from './entities/organization.entity';
import { OrganizationSubsidiary } from './entities/organization-subsidiary.entity';
import { OrganizationsService } from './organizations.service';
import { organizationsServiceWith } from './testing/organizations-service';
import { AppRoleHarness, createTestOrganization, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';

/**
 * A subsidiary's acquisition date, cost, investment account and end of control could not be set
 * after creation, so consolidation always warned that pre-acquisition equity could not be
 * separated. They can now, with the rules consolidation relies on.
 *
 * Asked by the parent, in its unit of work, as the application's role; the group is a fixture.
 */

describeWithDb('OrganizationsService.updateSubsidiary', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let service: Pick<OrganizationsService, 'updateSubsidiary'>;
  let parentId: string;
  let childId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const organizations = organizationsServiceWith({
      organizationRepository: db.uow.getRepository(Organization),
      subsidiaryRepository: db.uow.getRepository(OrganizationSubsidiary),
    });
    service = {
      updateSubsidiary: (parent, child, dto) => db.asTenant(parent, () => organizations.updateSubsidiary(parent, child, dto)),
    };
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    parentId = (await db.admin.getRepository(Organization).save({ country: 'DO', legalName: `Matriz ${stamp}` } as Organization)).id;
    // In the parent's tenant, as a subsidiary always is (`createSubsidiary`, `linkSubsidiary`): the
    // structure is visible only within the tenant of its companies (AUDIT-008).
    childId = await createTestOrganization(db.admin, `Filial ${stamp}`, { inTenantOf: parentId });
    await db.admin.getRepository(OrganizationSubsidiary).save({
      parentOrganizationId: parentId,
      subsidiaryOrganizationId: childId,
      ownership: 100,
    });
  });

  afterEach(async () => {
    await db.admin.getRepository(Organization).delete([parentId, childId]);
  });

  const account = async (organizationId: string, isPostable: boolean): Promise<string> => {
    const [row] = await db.admin.query(
      `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version")
       VALUES ($1, $2, '{"es":"Inversión"}', 'ASSET', 'NON_CURRENT_ASSET', 'DEBIT', $3, true, 1) RETURNING "id"`,
      [organizationId, `17${Math.floor(Math.random() * 1e6)}`, isPostable],
    );
    return row.id;
  };

  it('records ownership, acquisition and the parent\'s investment account', async () => {
    const investment = await account(parentId, true);

    const saved = await service.updateSubsidiary(parentId, childId, {
      ownership: 60,
      acquisitionDate: '2025-03-31',
      acquisitionCost: 1_250_000,
      investmentAccountId: investment,
    });

    expect(saved).toMatchObject({ ownership: 60, acquisitionDate: '2025-03-31', acquisitionCost: 1_250_000, investmentAccountId: investment });
  });

  it('refuses an investment account from the subsidiary\'s own books', async () => {
    const wrongBooks = await account(childId, true);
    await expect(
      service.updateSubsidiary(parentId, childId, { investmentAccountId: wrongBooks }),
    ).rejects.toMatchObject({ messageKey: 'organizations.subsidiary_investment_account_not_parent' });
  });

  it('refuses control ending before it began, and a company that is not a subsidiary', async () => {
    await expect(
      service.updateSubsidiary(parentId, childId, { acquisitionDate: '2025-06-01', controlEndedOn: '2025-01-01' }),
    ).rejects.toMatchObject({ messageKey: 'organizations.subsidiary_control_ends_before_acquisition' });
    await expect(service.updateSubsidiary(childId, parentId, { ownership: 10 })).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_not_found',
    });
  });
});
