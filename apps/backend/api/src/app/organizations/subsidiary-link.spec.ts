import { DataSource } from 'typeorm';
import { Organization } from './entities/organization.entity';
import { OrganizationSubsidiary } from './entities/organization-subsidiary.entity';
import { OrganizationsService } from './organizations.service';
import { ControlPlaneService } from '../control-plane/control-plane.service';
import { SubscriptionsService } from '../control-plane/subscriptions/subscriptions.service';
import { describeWithDb, newId, openTestDataSource } from '../common/database/testing/integration-db';

/**
 * FINB-35 (audit 2026-11-07): a subsidiary could only be created empty, so a company acquired with
 * years of books could not be consolidated. Linking one is now possible — and refused whenever it
 * would let someone move a company they do not administer into their group, or break the tree.
 *
 * A group's companies share one customer and one tenant (ADR-0005), so the company linked joins the
 * parent's with those it controls, and taking it from another customer needs the authority of that
 * customer's contract, not only of the company.
 */
describeWithDb('OrganizationsService.linkSubsidiary', () => {
  jest.setTimeout(60_000);
  let ds: DataSource;
  let service: OrganizationsService;
  const orgs: string[] = [];
  const users: string[] = [];
  const saas = { enforceLimit: jest.fn(async () => undefined) };
  const membership = {
    grant: jest.fn(async (userId: string, organizationId: string, manager: { query: (q: string, p: unknown[]) => Promise<unknown> }) =>
      manager.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, organizationId]),
    ),
  };

  const organization = async (label: string) => {
    const id = (await ds.getRepository(Organization).save({ legalName: `QA ${label} ${Date.now()}-${Math.random().toString(36).slice(2, 6)}` } as Organization)).id;
    orgs.push(id);
    return id;
  };
  /**
   * A person who is an ADMINISTRATOR (or a plain member) of the given organizations — and, unless
   * `owner: false`, the owner of each one's contract, as whoever signed a company up is.
   */
  const person = async (memberships: Array<{ organizationId: string; admin: boolean; owner?: boolean }>) => {
    const id = await newId(ds);
    await ds.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'QA', 'Link', 'ACTIVE')`, [id, `qa-link-${id}@virtex.test`]);
    users.push(id);
    for (const { organizationId, admin, owner = admin } of memberships) {
      await ds.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [id, organizationId]);
      const [{ id: roleId }] = await ds.query(
        `INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, true) RETURNING id`,
        [admin ? 'ADMINISTRATOR' : 'MEMBER', admin ? '*' : 'invoices:view', organizationId],
      );
      await ds.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [id, roleId]);
      if (owner) await controlPlane.recordFounder(ds.manager, organizationId, id);
    }
    return id;
  };

  /** Where a company is: its tenant and its customer. */
  const placement = async (organizationId: string) => {
    const [row] = await ds.query(
      `SELECT o."tenant_id" AS "tenantId", t."subscriber_organization_id" AS "customerId"
         FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
      [organizationId],
    );
    return row as { tenantId: string; customerId: string };
  };
  const customerExists = async (customerId: string) =>
    (await ds.query(`SELECT 1 FROM "control_plane"."subscriber_organizations" WHERE "id" = $1`, [customerId])).length === 1;

  let controlPlane: ControlPlaneService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    const subscriptions = new SubscriptionsService();
    controlPlane = new ControlPlaneService(ds, subscriptions);
    service = new OrganizationsService(
      ds.getRepository(Organization),
      ds.getRepository(OrganizationSubsidiary),
      {} as never,
      saas as never,
      {} as never,
      membership as never,
      {} as never,
      controlPlane,
      subscriptions,
    );
  });

  afterAll(async () => {
    await ds.query(`DELETE FROM organization_subsidiaries WHERE parent_organization_id = ANY($1::uuid[]) OR subsidiary_organization_id = ANY($1::uuid[])`, [orgs]);
    await ds.query(`DELETE FROM user_roles WHERE user_id = ANY($1::uuid[])`, [users]);
    await ds.query(`DELETE FROM user_organizations WHERE user_id = ANY($1::uuid[])`, [users]);
    await ds.query(`DELETE FROM roles WHERE organization_id = ANY($1::uuid[])`, [orgs]);
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [orgs]);
    await ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    await ds.destroy();
  });

  it('links a company the person administers, with its acquisition data', async () => {
    const parent = await organization('Matriz');
    const acquired = await organization('Adquirida');
    const admin = await person([{ organizationId: parent, admin: true }, { organizationId: acquired, admin: true }]);
    const link = await service.linkSubsidiary(parent, { organizationId: acquired, ownership: 70, acquisitionDate: '2026-03-31', acquisitionCost: 5000 }, admin);
    expect(link).toMatchObject({ parentOrganizationId: parent, subsidiaryOrganizationId: acquired, ownership: 70 });
    expect(saas.enforceLimit).toHaveBeenCalled();
  });

  it("refuses a company the person only belongs to, or not at all — as not found", async () => {
    const parent = await organization('Matriz');
    const foreign = await organization('Ajena');
    const member = await person([{ organizationId: parent, admin: true }, { organizationId: foreign, admin: false }]);
    await expect(service.linkSubsidiary(parent, { organizationId: foreign, ownership: 100 }, member)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_not_found',
    });
    const stranger = await organization('Desconocida');
    await expect(service.linkSubsidiary(parent, { organizationId: stranger, ownership: 100 }, member)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_not_found',
    });
  });

  it('knows an administrator by what they may do there, not by the name of a role', async () => {
    const parent = await organization('Matriz');
    const foreign = await organization('Ajena');
    const named = await person([{ organizationId: parent, admin: true }, { organizationId: foreign, admin: true }]);
    await ds.query(`UPDATE roles SET permissions = 'invoices:view' WHERE organization_id = $1`, [foreign]);
    await expect(service.linkSubsidiary(parent, { organizationId: foreign, ownership: 100 }, named)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_not_found',
    });
    await ds.query(`UPDATE roles SET name = 'Gerencia', permissions = 'users:edit,roles:edit,settings:*' WHERE organization_id = $1`, [foreign]);
    await expect(service.linkSubsidiary(parent, { organizationId: foreign, ownership: 100 }, named)).resolves.toMatchObject({
      subsidiaryOrganizationId: foreign,
    });
  });

  it('brings the company, with the companies it controls, under the group\'s customer and tenant', async () => {
    const parent = await organization('Matriz');
    const acquired = await organization('Adquirida');
    const below = await organization('Filial de la adquirida');
    const admin = await person([parent, acquired, below].map((organizationId) => ({ organizationId, admin: true })));

    // The acquired company is already a group of its own: its subsidiary joins its tenant first.
    const belowBefore = await placement(below);
    await service.linkSubsidiary(acquired, { organizationId: below, ownership: 100 }, admin);
    expect((await placement(below)).tenantId).toBe((await placement(acquired)).tenantId);
    // The customer it left had nothing else, so it is gone, with its tenant and its members.
    expect(await customerExists(belowBefore.customerId)).toBe(false);

    const acquiredBefore = await placement(acquired);
    await service.linkSubsidiary(parent, { organizationId: acquired, ownership: 80 }, admin);
    const home = await placement(parent);
    expect(await placement(acquired)).toEqual(home);
    expect(await placement(below)).toEqual(home);
    expect(await customerExists(acquiredBefore.customerId)).toBe(false);
  });

  it('refuses to take a company from a customer whose contract the person does not administer, and moves nothing', async () => {
    const parent = await organization('Matriz');
    const acquired = await organization('Adquirida');
    // Administrator of both companies, but of the acquired one's contract only through somebody else.
    const admin = await person([
      { organizationId: parent, admin: true },
      { organizationId: acquired, admin: true, owner: false },
    ]);
    const before = await placement(acquired);
    await expect(service.linkSubsidiary(parent, { organizationId: acquired, ownership: 100 }, admin)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_contract_not_administered',
      params: { company: expect.stringContaining('Adquirida') },
    });
    expect(await placement(acquired)).toEqual(before);
    expect(
      await ds.query(`SELECT 1 FROM organization_subsidiaries WHERE subsidiary_organization_id = $1`, [acquired]),
    ).toHaveLength(0);
  });

  it('sells a former subsidiary to another group: it moves to the buyer, and the seller keeps the rest', async () => {
    const seller = await organization('Vendedora');
    const sold = await organization('Vendida');
    const buyer = await organization('Compradora');
    const admin = await person([seller, sold, buyer].map((organizationId) => ({ organizationId, admin: true })));
    await service.linkSubsidiary(seller, { organizationId: sold, ownership: 100 }, admin);
    const sellerHome = await placement(seller);
    expect(await placement(sold)).toEqual(sellerHome);

    await ds.query(
      `UPDATE organization_subsidiaries SET control_ended_on = DATE '2026-06-30'
        WHERE parent_organization_id = $1 AND subsidiary_organization_id = $2`,
      [seller, sold],
    );
    await service.linkSubsidiary(buyer, { organizationId: sold, ownership: 100 }, admin);
    expect(await placement(sold)).toEqual(await placement(buyer));
    // The seller's customer and tenant still hold the seller.
    expect(await placement(seller)).toEqual(sellerHome);
  });

  it('refuses a cycle and a company another parent controls', async () => {
    const top = await organization('Cabecera');
    const middle = await organization('Intermedia');
    const other = await organization('Otro grupo');
    const admin = await person([top, middle, other].map((organizationId) => ({ organizationId, admin: true })));
    await service.linkSubsidiary(top, { organizationId: middle, ownership: 100 }, admin);

    // `top` owns `middle`: `middle` cannot own `top`.
    await expect(service.linkSubsidiary(middle, { organizationId: top, ownership: 100 }, admin)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_would_create_cycle',
    });
    // `middle` is controlled by `top`: `other` cannot take it too.
    await expect(service.linkSubsidiary(other, { organizationId: middle, ownership: 60 }, admin)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_controlled_by_another_parent',
    });
    await expect(service.linkSubsidiary(top, { organizationId: middle, ownership: 100 }, admin)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_already_linked',
    });
    await expect(service.linkSubsidiary(top, { organizationId: top, ownership: 100 }, admin)).rejects.toMatchObject({
      messageKey: 'organizations.subsidiary_cannot_be_itself',
    });
  });
});
