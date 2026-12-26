import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * `intercompany_transactions` under its own policies (AUDIT-008), as the application's role.
 *
 * A movement belongs to its two parties: either sees it, only the sender records it, either may
 * advance it, and nobody — not even a party — can move it to a third company. The parent of both
 * is not a party, and does not see it: consolidation reads each movement as its sender.
 */
describeWithDb('intercompany_transactions row-level security', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let parent: string;
  let sender: string;
  let receiver: string;
  let outsider: string;
  let movement: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    parent = await createTestOrganization(db.admin, 'IC matriz');
    sender = await createTestOrganization(db.admin, 'IC emisora', { inTenantOf: parent });
    receiver = await createTestOrganization(db.admin, 'IC receptora', { inTenantOf: parent });
    outsider = await createTestOrganization(db.admin, 'IC ajena');
    [{ id: movement }] = await db.admin.query(
      `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, currency_code, description)
       VALUES ($1, $2, 1000, 'DOP', 'Préstamo entre filiales') RETURNING id`,
      [sender, receiver],
    );
  });

  afterAll(async () => {
    for (const id of [sender, receiver, outsider]) await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [id]);
    await dropTestOrganization(db.admin, parent);
    await db?.close();
  });

  const visible = (asCompany: string) =>
    db.asTenant(asCompany, (manager) =>
      manager.query(`SELECT count(*)::int AS n FROM intercompany_transactions WHERE id = $1`, [movement]),
    );

  it('is visible to either party and to nobody else, the parent of both included', async () => {
    await expect(visible(sender)).resolves.toEqual([{ n: 1 }]);
    await expect(visible(receiver)).resolves.toEqual([{ n: 1 }]);
    await expect(visible(parent)).resolves.toEqual([{ n: 0 }]);
    await expect(visible(outsider)).resolves.toEqual([{ n: 0 }]);
    // No company in play: nothing.
    await expect(db.app.query(`SELECT count(*)::int AS n FROM intercompany_transactions WHERE id = $1`, [movement])).resolves.toEqual([{ n: 0 }]);
  });

  it('is recorded only by its sender', async () => {
    const record = (asCompany: string, from: string, to: string) =>
      db.asTenant(asCompany, (manager) =>
        manager.query(
          `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, currency_code, description)
           VALUES ($1, $2, 5, 'DOP', 'Prueba') RETURNING id`,
          [from, to],
        ),
      );
    // The receiver cannot record a movement in the sender's name, nor can a third company.
    await expect(record(receiver, sender, receiver)).rejects.toThrow(/row-level security/);
    await expect(record(outsider, sender, receiver)).rejects.toThrow(/row-level security/);
    const [{ id }] = await record(sender, sender, receiver);
    await db.admin.query(`DELETE FROM intercompany_transactions WHERE id = $1`, [id]);
  });

  it('is advanced by either party, and by no one else', async () => {
    const advance = (asCompany: string) =>
      db.asTenant(asCompany, async (manager) => {
        const result = await manager.query(
          `UPDATE intercompany_transactions SET failure_reason = $2 WHERE id = $1`,
          [movement, `por ${asCompany}`],
        );
        return result[1] as number;
      });
    await expect(advance(receiver)).resolves.toBe(1);
    await expect(advance(sender)).resolves.toBe(1);
    await expect(advance(outsider)).resolves.toBe(0);
    await expect(advance(parent)).resolves.toBe(0);
  });

  it('never changes parties, not even at the hand of one of them', async () => {
    await expect(
      db.asTenant(sender, (manager) =>
        manager.query(`UPDATE intercompany_transactions SET to_organization_id = $2 WHERE id = $1`, [movement, outsider]),
      ),
    ).rejects.toThrow(/parties of an intercompany transaction cannot change/);
  });

  it('is never deleted by the application', async () => {
    // Not granted DELETE (RetirePreviousVersionSessions1790202200000): refused before any policy is asked.
    await expect(db.asTenant(sender, (manager) => manager.query(`DELETE FROM intercompany_transactions WHERE id = $1`, [movement]))).rejects.toMatchObject({
      code: '42501',
      message: expect.stringMatching(/permission denied for table intercompany_transactions/),
    });
    await expect(visible(sender)).resolves.toEqual([{ n: 1 }]);
  });
});
