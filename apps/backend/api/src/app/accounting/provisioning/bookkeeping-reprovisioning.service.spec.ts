import { BookkeepingReprovisioningService } from './bookkeeping-reprovisioning.service';
import { TenantBookkeepingProvisioner } from './tenant-bookkeeping.provisioner';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * Reprovisioning a company runs the provisioner in the currency its books are kept in, and answers
 * what still stops it from invoicing (FIN-AC-06). It lived in the controller; here it is the
 * service's, against the migrated schema.
 */
describeWithDb('reprovisioning a company’s bookkeeping (FIN-AC-06)', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  const provision = jest.fn(async () => undefined);
  const invoicingGaps = jest.fn(async () => ['chart_of_accounts']);
  let service: BookkeepingReprovisioningService;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'reprovision');
    // The provisioner has its own suite; here it records what it was asked to do.
    service = new BookkeepingReprovisioningService(db.uow, { provision, invoicingGaps } as unknown as TenantBookkeepingProvisioner);
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));
  beforeEach(() => provision.mockClear());

  afterAll(() => db?.close());

  it('uses the currency the books are kept in, and returns what is still missing', async () => {
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'EUR')`, [organizationId]);
    await expect(db.asTenant(organizationId, () => service.reprovision(organizationId))).resolves.toEqual({ gaps: ['chart_of_accounts'] });
    expect(provision).toHaveBeenCalledWith(expect.objectContaining({ id: organizationId }), 'EUR', expect.anything());
    await db.admin.query(`DELETE FROM organization_settings WHERE organization_id = $1`, [organizationId]);
  });

  it('a company whose settings were never written takes its market’s currency, as at signup', async () => {
    await db.admin.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
    await db.asTenant(organizationId, () => service.reprovision(organizationId));
    expect(provision).toHaveBeenLastCalledWith(expect.anything(), 'MXN', expect.anything());

    // A country the product is not sold in cannot be a company's: the catalogue refuses it, so
    // there is no currency to fall back to (`FK_organizations_country`).
    await expect(db.admin.query(`UPDATE organizations SET country = 'ZZ' WHERE id = $1`, [organizationId])).rejects.toMatchObject({
      code: '23503',
      constraint: 'FK_organizations_country',
    });
  });
});
