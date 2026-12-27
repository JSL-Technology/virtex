import { Organization } from '../entities/organization.entity';
import { OrganizationSubsidiary } from '../entities/organization-subsidiary.entity';
import { inSameCorporateGroup } from './corporate-group.contract';
import { AppRoleHarness, createTestOrganization, describeWithDb, openAppRoleHarness } from '../../common/database/testing/integration-db';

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

  /**
   * A company of its own customer and tenant, or — with `inTenantOf` — one placed in another
   * company's tenant, as every company of a group is (`createSubsidiary`, `linkSubsidiary`).
   */
  const company = async (name: string, inTenantOf?: string): Promise<string> => {
    const id = inTenantOf
      ? await createTestOrganization(db.admin, name, { inTenantOf })
      : (
          await db.admin.getRepository(Organization).save(
            db.admin.getRepository(Organization).create({
              country: 'DO',
              legalName: `${name} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              timezone: 'America/Santo_Domingo',
            }),
          )
        ).id;
    created.push(id);
    return id;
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
    const child = await company('Filial', parent);
    await link(parent, child);

    await expect(ask(parent, child)).resolves.toBe(true);
    await expect(ask(child, parent)).resolves.toBe(true);
  });

  it('treats two subsidiaries of one parent as one group', async () => {
    const parent = await company('Matriz');
    const a = await company('Filial A', parent);
    const b = await company('Filial B', parent);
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
    const sold = await company('Vendida', parent);
    const kept = await company('Conservada', parent);
    await link(parent, sold, '2020-01-01');
    await link(parent, kept);

    await expect(ask(parent, sold)).resolves.toBe(false);
    await expect(ask(sold, kept)).resolves.toBe(false);
    await expect(ask(parent, kept)).resolves.toBe(true);
  });

  // ── The structure is the customer's, and nobody else's (AUDIT-008) ──────────

  it("another customer's company cannot read the group's structure at all", async () => {
    const parent = await company('Matriz');
    const child = await company('Filial', parent);
    await link(parent, child);
    const outsider = await company('Otro cliente');

    const seen = (asCompany: string) =>
      db.asTenant(asCompany, (manager) =>
        manager.query(`SELECT count(*)::int AS n FROM organization_subsidiaries WHERE parent_organization_id = $1`, [parent]),
      );
    await expect(seen(parent)).resolves.toEqual([{ n: 1 }]);
    await expect(seen(child)).resolves.toEqual([{ n: 1 }]);
    await expect(seen(outsider)).resolves.toEqual([{ n: 0 }]);
    await expect(ask(outsider, child)).resolves.toBe(false);
  });

  it('a link across two customers is not a group: neither side sees it', async () => {
    // Not a state the product creates — `linkSubsidiary` moves the company into the parent's
    // tenant first — but one a restore or a manual change could leave behind.
    const parent = await company('Matriz');
    const elsewhere = await company('En otro tenant');
    await link(parent, elsewhere);

    await expect(ask(parent, elsewhere)).resolves.toBe(false);
    await expect(ask(elsewhere, parent)).resolves.toBe(false);
  });

  it('only the parent links a subsidiary, and only one inside its tenant', async () => {
    const parent = await company('Matriz');
    const child = await company('Filial', parent);
    const outsider = await company('Otro cliente');
    const insert = (asCompany: string, parentId: string, subsidiaryId: string) =>
      db.asTenant(asCompany, (manager) =>
        manager.query(
          `INSERT INTO organization_subsidiaries (parent_organization_id, subsidiary_organization_id, ownership) VALUES ($1, $2, 60)`,
          [parentId, subsidiaryId],
        ),
      );

    // The subsidiary cannot declare itself the parent's, and the parent cannot reach into another tenant.
    await expect(insert(child, parent, child)).rejects.toThrow(/row-level security/);
    await expect(insert(parent, parent, outsider)).rejects.toThrow(/row-level security/);
    await expect(insert(parent, parent, child)).resolves.toBeDefined();
  });

  it('a company has one controlling parent, held by the database', async () => {
    const parent = await company('Matriz');
    const other = await company('Otra matriz', parent);
    const child = await company('Filial', parent);
    await link(parent, child);
    await expect(link(other, child)).rejects.toThrow(/UQ_organization_subsidiaries_one_active_parent/);
  });
});
