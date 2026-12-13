import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The objects whose deletion failed, kept until a sweep deletes them (`StorageReclaimer`).
 *
 * Platform data: a key and why it was let go, no tenant column and nothing of the object's
 * contents. The app role reaches it through the schema's default privileges.
 */
export class StoragePendingDeletions1790130500000 implements MigrationInterface {
  name = 'StoragePendingDeletions1790130500000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "storage_pending_deletions" (
        "storage_key" text NOT NULL,
        "reason" varchar(64) NOT NULL,
        "attempts" int NOT NULL DEFAULT 0,
        "last_error" text NULL,
        "next_attempt_at" timestamptz NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_storage_pending_deletions" PRIMARY KEY ("storage_key")
      )`);
    await q.query(`CREATE INDEX "IDX_storage_pending_deletions_due" ON "storage_pending_deletions" ("next_attempt_at")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "storage_pending_deletions"`);
  }
}
