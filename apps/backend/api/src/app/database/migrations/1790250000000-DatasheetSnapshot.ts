import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What a «snapshot» book showed when it was saved. The mode could be chosen and was stored, and the
 * sheet went on asking for today's figures.
 */
export class DatasheetSnapshot1790250000000 implements MigrationInterface {
  name = 'DatasheetSnapshot1790250000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "datasheet_sheets" ADD COLUMN IF NOT EXISTS "snapshot" jsonb`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "datasheet_sheets" DROP COLUMN IF EXISTS "snapshot"`);
  }
}
