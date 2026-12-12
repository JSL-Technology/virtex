import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource } from '../common/database/testing/integration-db';

/** Audit 2026-12-12, H-07: issued fiscal records are kept for the market's period (DO: ten years). */
describeWithDb('fiscal records cannot be deleted while they must be kept', () => {
  let ds: DataSource;
  let organizationId: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA-RETENCION');
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
  });

  afterAll(() => dropTestOrganization(ds, organizationId));

  const received = async (receivedAt: string) => {
    const id = await newId(ds);
    await ds.query(
      `INSERT INTO received_fiscal_documents (id, organization_id, country_code, kind, issuer_tax_id, document_number, status, payload, received_at)
       VALUES ($1, $2, 'DO', 'FISCAL_DOCUMENT', '131190317', $3, 'RECEIVED', '<ECF/>', $4)`,
      [id, organizationId, `E31${String(Math.floor(Math.random() * 1e10)).padStart(10, '0')}`, receivedAt],
    );
    return id;
  };

  it('refuses to delete a received e-CF inside the ten years, whatever path issues the DELETE', async () => {
    const id = await received(new Date().toISOString());
    await expect(ds.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [id])).rejects.toMatchObject({
      message: expect.stringContaining('período de conservación (10 años'),
    });
  });

  it('lets go of one past its period, and of any under the declared exception', async () => {
    const old = await received('2014-01-15T12:00:00Z');
    await expect(ds.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [old])).resolves.toBeDefined();

    const recent = await received(new Date().toISOString());
    await ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
      await manager.query(`DELETE FROM received_fiscal_documents WHERE id = $1`, [recent]);
    });
    expect(await ds.query(`SELECT 1 FROM received_fiscal_documents WHERE id = $1`, [recent])).toHaveLength(0);
  });

  it('holds the tenant itself only where the deployment asked for it', async () => {
    const other = await createTestOrganization(ds, 'QA-RETENCION-2');
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [other]);
    await ds.query(`INSERT INTO pos_sales (id, organization_id, "terminalId", fiscal_number) VALUES ($1, $2, 'T1', 'B0200000001')`, [
      await newId(ds),
      other,
    ]);
    // A deployment that asked for it: the tenant with a till receipt inside its period stays.
    await expect(
      ds.transaction(async (manager) => {
        await manager.query(`SET LOCAL virtex.fiscal_retention_tenant = 'on'`);
        await manager.query(`DELETE FROM organizations WHERE id = $1`, [other]);
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('período de conservación') });
    // Without that setting, the tenant goes and its records with it (cascade).
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [other]);
    expect(await ds.query(`SELECT 1 FROM organizations WHERE id = $1`, [other])).toHaveLength(0);
  });
});
