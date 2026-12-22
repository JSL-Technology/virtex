import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Whether the charge of a failed signup has been undone (guide 16 §4.4).
 *
 * A paid signup whose account cannot be created ends as `failed`, and its subscription is cancelled
 * and refunded afterwards, at the provider, where no transaction of ours reaches. Nothing said whether
 * that second part had happened: a process that died in between, or a provider that did not answer,
 * left a customer paying every month for an account that does not exist, on a row that looked the same
 * as one already resolved.
 *
 * Null on a failed row means the charge is still held: the next call undoes it, and the provider keeps
 * delivering the event until one does. Rows that failed before this column stay null on purpose: their
 * subscriptions were cancelled, but the refund was never asked for, because the field it was read from
 * had left the provider's API. They are still work for an operator.
 */
export class PendingRegistrationChargeUndone1790131700000 implements MigrationInterface {
  name = 'PendingRegistrationChargeUndone1790131700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pending_registrations" ADD COLUMN IF NOT EXISTS "charge_undone_at" TIMESTAMP WITH TIME ZONE NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pending_registrations" DROP COLUMN IF EXISTS "charge_undone_at"`);
  }
}
