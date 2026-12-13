import { ReturnsService } from './returns/returns.service';
import { ReturnDatasetFactory } from './returns/return-dataset';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * FAC-CMP-01 / INV-01 (audit 2026-11-07): the 607 and the 608 answered 500 for EVERY Dominican tenant.
 * The till query named `created_at` and `payment_method`; pos_sales calls them "createdAt" and
 * "paymentMethod". The unit spec of the 607 used test doubles for the till, so nothing ran the SQL.
 * This runs it against the migrated schema, with a paid and a voided ticket.
 */
describeWithDb('607 / 608 include the tills, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let returns: ReturnsService;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'dgii-till');
    await db.admin.query(`UPDATE organizations SET country = 'DO', tax_id = '131246753' WHERE id = $1`, [organizationId]);
    const sale = (ncf: string, status: string, voidReason: string | null) =>
      db.admin.query(
        `INSERT INTO pos_sales (organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type, void_reason, voided_at)
         VALUES ($1, 'QA-T1', $2, 100, 18, 118, 'cash', $3::pos_sales_status_enum, '2026-10-15T15:00:00Z', $4, 120, 2, $5, 'B02', $6,
                 CASE WHEN $3::text = 'CANCELLED' THEN '2026-10-15T16:00:00Z'::timestamptz END)`,
        [
          organizationId,
          JSON.stringify([{ lineSubtotal: 100, isService: false }]),
          status,
          JSON.stringify([{ method: 'cash', amount: 120 }]),
          ncf,
          voidReason,
        ],
      );
    await sale('B0200000101', 'PAID', null);
    await sale('B0200000102', 'CANCELLED', 'QA error de digitación');

    returns = new ReturnsService(
      // By entity name: the class belongs to another module (verify:boundaries).
      db.app.getRepository('Organization'),
      new ReturnDatasetFactory(
        db.app,
        {} as never, // AccountBalancesService: a sales return reads no ledger
        {} as never, // PurchaseFiscalRecordsRegistry: nor any purchase
        {} as never, // PayrollFiscalRecordsRegistry: nor any payslip
      ),
    );
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  afterAll(() => db?.close());

  it('the 607 is generated and declares the paid ticket', () =>
    db.asTenant(organizationId, async () => {
      const report = (await returns.generate(organizationId, '607', { year: 2026, month: 10 })).body;
      expect(report).toContain('B0200000101');
    }));

  it('the 608 is generated and declares the voided ticket', () =>
    db.asTenant(organizationId, async () => {
      const report = (await returns.generate(organizationId, '608', { year: 2026, month: 10 })).body;
      expect(report).toContain('B0200000102');
      expect(report).not.toContain('B0200000101');
    }));
});
