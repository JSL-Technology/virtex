import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What an archived message was before, so that archiving one can be undone.
 *
 * Archiving a message ran on click and had no way back: the status it had was overwritten, and a
 * supplier's bill archived by mistake disappeared from the only list that showed it (auditoría V-31).
 */
export class InboundMessageRestore1790230000000 implements MigrationInterface {
  name = 'InboundMessageRestore1790230000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "inbound_messages" ADD COLUMN IF NOT EXISTS "status_before_dismissal" character varying(16)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "inbound_messages" DROP COLUMN IF EXISTS "status_before_dismissal"`);
  }
}
