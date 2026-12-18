import { Organization } from '../entities/organization.entity';
import { OrganizationSubsidiary } from '../entities/organization-subsidiary.entity';
import { inSameCorporateGroup } from './corporate-group.contract';
import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../../common/database/testing/integration-db';

/**
 * Intercompany authorised itself against a table nothing wrote, so a subsidiary created from
 * «Estructura empresarial» could never receive an intercompany transaction. The group is now read
 * from the same relationship the interface writes and consolidation reads.
 *
 * Asked as intercompany asks it: by the first company, in its unit of work, as the application's
 * role. The companies and the group are fixtures.
 */

describeWithDb('inSameCorporateGroup', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  const ask = (from: string, to: string) => db.asTenant(from, (manager) => inSameCorporateGroup(manager, from, to));
  const created: string[] = [];

  beforeAll(async () => {
    db = await openAppRoleHarness();
  });

  afterAll(async () => {
    if (created.length) await db.admin.getRepository(Organization).delete(created);
    await db?.close();
  });

  const company = async (name: string): Promise<string> => {
    const saved = await db.admin.getRepository(Organization).save(
      db.admin.getRepository(Organization).create({
        legalName: `${name} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    created.push(saved.id);
    return saved.id;
  };

  const link = (parent: string, subsidiary: string, controlEndedOn: string | null = null) =>
    db.admin.getRepository(OrganizationSubsidiary).save({
      parentOrganizationId: parent,
      subsidiaryOrganizationId: subsidiary,
      ownership: 80,
      controlEndedOn,
    });

  it('treats a parent and its subsidiary as one group, in either direction', async () => {
    const parent = await company('Matriz');
    const child = await company('Filial');
    await link(parent, child);

    await expect(ask(parent, child)).resolves.toBe(true);
    await expect(ask(child, parent)).resolves.toBe(true);
  });

  it('treats two subsidiaries of one parent as one group', async () => {
    const parent = await company('Matriz');
    const a = await company('Filial A');
    const b = await company('Filial B');
    await link(parent, a);
    await link(parent, b);

    await expect(ask(a, b)).resolves.toBe(true);
  });

  it('refuses unrelated companies and a company paired with itself', async () => {
    const a = await company('Ajena A');
    const b = await company('Ajena B');

    await expect(ask(a, b)).resolves.toBe(false);
    await expect(ask(a, a)).resolves.toBe(false);
  });

  it('no longer counts a company whose control has ended', async () => {
    const parent = await company('Matriz');
    const sold = await company('Vendida');
    const kept = await company('Conservada');
    await link(parent, sold, '2020-01-01');
    await link(parent, kept);

    await expect(ask(parent, sold)).resolves.toBe(false);
    await expect(ask(sold, kept)).resolves.toBe(false);
    await expect(ask(parent, kept)).resolves.toBe(true);
  });
});
