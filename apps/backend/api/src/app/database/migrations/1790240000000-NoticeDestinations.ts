import { MigrationInterface, QueryRunner } from 'typeorm';
import { nameNoticeDestinations } from './support/notice-destinations-1790240000000';

/**
 * A notice says what it is about, not where that opens (auditoría V-34).
 *
 * It stored an address of the client written by the server. Three of them opened nothing, and any
 * screen that moved broke every notice already sent. The address stays, and is still written, for one
 * version: the previous one reads it, and has to be able to come back.
 */
export class NoticeDestinations1790240000000 implements MigrationInterface {
  name = 'NoticeDestinations1790240000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "notification"
        ADD COLUMN IF NOT EXISTS "destination_type" character varying(60),
        ADD COLUMN IF NOT EXISTS "destination_id" character varying(120)
    `);
    await nameNoticeDestinations(q);
    // Answering a task reads every notice about it, in the whole company.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_notification_org_destination"
        ON "notification" ("organization_id", "destination_type", "destination_id")
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_notification_org_destination"`);
    await q.query(`
      ALTER TABLE "notification"
        DROP COLUMN IF EXISTS "destination_id",
        DROP COLUMN IF EXISTS "destination_type"
    `);
  }
}
