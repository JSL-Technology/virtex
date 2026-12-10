import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Whether the company's electronic receptor declared authentication.
 *
 * A receptor's «Recepción» and «Aprobación comercial» services may be protected by a token its
 * counterparties first obtain from its authentication service; whether they are is the company's
 * declaration to its authority. Off by default: an undeclared token requirement would refuse every
 * document a supplier sends.
 */
export class InboundAuthentication1790040000000 implements MigrationInterface {
  name = 'InboundAuthentication1790040000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "fiscal_regime_settings" ADD COLUMN IF NOT EXISTS "inbound_authentication" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_regime_settings" DROP COLUMN IF EXISTS "inbound_authentication"`);
  }
}
