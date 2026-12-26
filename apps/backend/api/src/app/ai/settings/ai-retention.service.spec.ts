import { AiRetentionService } from './ai-retention.service';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/** Conversations go when the company said they go; what the AI proposed stays. */
describeWithDb('AiRetentionService', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let userId: string;
  let service: AiRetentionService;

  const conversation = async (daysAgo: number, owner = userId) => {
    const id = await newId(db.admin);
    await db.admin.query(
      `INSERT INTO ai_conversations (id, organization_id, user_id, title, updated_at) VALUES ($1, $2, $3, 't', now() - make_interval(days => $4::int))`,
      [id, organizationId, owner, daysAgo],
    );
    return id;
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'ai-retention');
    userId = await newId(db.admin);
    await db.admin.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'R', 'T', 'ACTIVE')`, [
      userId,
      `retention-${userId}@virtex.test`,
    ]);
    await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [userId, organizationId]);
    const settings = { get: async () => ({ conversationRetentionDays: 30 }) };
    service = new AiRetentionService(db.uow, settings as never, {} as never);
  });

  afterAll(async () => {
    await db.admin.query(`DELETE FROM user_organizations WHERE user_id = $1`, [userId]);
    await db.admin.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await dropTestOrganization(db.admin, organizationId);
  });

  afterAll(() => db?.close());

  it('deletes what is past the retention period and what belongs to someone who left; keeps the proposals', () =>
    db.asTenant(organizationId, async () => {
      const recent = await conversation(5);
      const old = await conversation(45);
      const formerMember = await conversation(1, await newId(db.admin));
      await db.admin.query(
        `INSERT INTO ai_pending_actions (organization_id, conversation_id, user_id, tool, input, summary, preview, status)
         VALUES ($1, $2, $3, 'draft_quote', '{}', 's', '{}', 'CONFIRMED')`,
        [organizationId, old, userId],
      );

      expect(await service.purge(organizationId)).toBe(2);
      const left: Array<{ id: string }> = await db.admin.query(`SELECT id FROM ai_conversations WHERE organization_id = $1`, [organizationId]);
      expect(left.map((row) => row.id)).toEqual([recent]);
      expect(left.map((row) => row.id)).not.toContain(formerMember);
      const proposals: Array<{ conversation_id: string | null; status: string }> = await db.admin.query(
        `SELECT conversation_id, status FROM ai_pending_actions WHERE organization_id = $1`,
        [organizationId],
      );
      expect(proposals).toEqual([{ conversation_id: null, status: 'CONFIRMED' }]);
    }));
});
