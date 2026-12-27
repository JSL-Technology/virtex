import { PAYMENT_SETTLEMENT_KINDS, RECEIPT_SETTLEMENT_KINDS } from '@virtex/shared/types';
import type { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';

/** The lists the database keeps are the one the code declares (audit 2026-12-27, FU-34). */
describeWithDb('how a payment settles, in the database', () => {
  let ds: DataSource;
  beforeAll(async () => {
    ds = await openTestDataSource();
  });
  afterAll(() => ds?.destroy());
  const sorted = (values: readonly string[]) => [...values].sort();
  const checked = async (constraint: string): Promise<string[]> => {
    const [{ definition }] = await ds.query(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = $1`, [constraint]);
    return sorted([...definition.matchAll(/'([A-Z_]+)'/g)].map((match: RegExpMatchArray) => match[1]));
  };

  it('takes for a company’s method and for a receipt the kinds the code declares, and no other', async () => {
    expect(await checked('CHK_payment_methods_kind')).toEqual(sorted(PAYMENT_SETTLEMENT_KINDS));
    expect(await checked('CHK_customer_payments_payment_method')).toEqual(sorted(RECEIPT_SETTLEMENT_KINDS));
  });

  it('takes for an invoice the kinds the code declares, and no other', async () => {
    const rows: Array<{ label: string }> = await ds.query(
      `SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'invoices_payment_method_enum'`,
    );
    expect(sorted(rows.map((row) => row.label))).toEqual(sorted(PAYMENT_SETTLEMENT_KINDS));
  });
});
