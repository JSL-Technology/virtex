import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The attachments a mailbox did not keep, recorded by name with the reason.
 *
 * A mailed attachment used to be judged by the type its sender declared, and the ones refused were
 * dropped without a trace: a PDF that a mail program declared as `application/octet-stream` — as
 * many do — simply never arrived, and nobody could tell. Attachments are now judged by their bytes
 * (`UploadInspector`, purpose `inboundMail`), and each one that is not kept is listed here as
 * `{ fileName, reason }`, for the inbox to show beside the message. Messages received before this
 * have nothing to list: what they dropped was never recorded.
 */
export class InboundMailSkippedAttachments1789935000000 implements MigrationInterface {
  name = 'InboundMailSkippedAttachments1789935000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "inbound_messages" ADD COLUMN IF NOT EXISTS "skipped_attachments" jsonb NOT NULL DEFAULT '[]'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "inbound_messages" DROP COLUMN IF EXISTS "skipped_attachments"`);
  }
}
