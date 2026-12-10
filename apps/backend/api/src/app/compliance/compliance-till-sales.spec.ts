import { DataSource } from 'typeorm';
import { ReturnsService } from './returns/returns.service';
import { ReturnDatasetFactory } from './returns/return-dataset';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';

/**
 * FAC-CMP-01 / INV-01 (audit 2026-11-07): the 607 and the 608 answered 500 for EVERY Dominican tenant.
 * The till query named `created_at` and `payment_method`; pos_sales calls them "createdAt" and
 * "paymentMethod". The unit spec of the 607 used test doubles for the till, so nothing ran the SQL.
 * This runs it against the migrated schema, with a paid and a voided ticket.
 */
describeWithDb('607 / 608 include the tills, against the real schema', () => {
  let ds: DataSource;
  let organizationId: string;
  let returns: ReturnsService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'dgii-till');
    await ds.query(`UPDATE organizations SET country = 'DO', tax_id = '131246753', fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`, [organizationId]);
    const sale = (ncf: string, status: string, voidReason: string | null) =>
      ds.query(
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
    // A large factura de consumo: a 607 line of its own (Norma General 10-18).
    await ds.query(
      `INSERT INTO pos_sales (organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                              payments, amount_tendered, change_due, fiscal_number, fiscal_document_type)
       VALUES ($1, 'QA-T1', $2, 300000, 54000, 354000, 'cash', 'PAID', '2026-10-16T15:00:00Z', $3, 354000, 0, 'B0200000103', 'B02')`,
      [organizationId, JSON.stringify([{ lineSubtotal: 300000, isService: false }]), JSON.stringify([{ method: 'cash', amount: 354000 }])],
    );

    returns = new ReturnsService(
      // By entity name: the class belongs to another module (verify:boundaries).
      ds.getRepository('Organization'),
      new ReturnDatasetFactory(
        ds,
        {} as never, // AccountBalancesService: a sales return reads no ledger
        {} as never, // PurchaseFiscalRecordsRegistry: nor any purchase
        {} as never, // PayrollFiscalRecordsRegistry: nor any payslip
      ),
    );
  });

  afterAll(() => dropTestOrganization(ds, organizationId));

  it('the 607 leaves the small paid ticket to the consumer summary and refuses the large one without a buyer', async () => {
    // A till ticket names no buyer, and a factura de consumo of RD$250,000 or more is a 607 line
    // that must: the file is refused, naming it.
    await expect(returns.generate(organizationId, '607', { year: 2026, month: 10 })).rejects.toMatchObject({
      messageKey: 'compliance.report_607_record_incomplete',
      params: { count: 1, documents: 'B0200000103 (1)' },
    });
  });

  it('the 607-FC summary counts every paid ticket, small and large, and not the voided one', async () => {
    const summary = (await returns.generate(organizationId, '607-FC', { year: 2026, month: 10 })).body.split('\r\n');
    expect(summary).toContain('Cantidad NCFs Emitidos de F.C.|2');
    expect(summary).toContain('Total Monto Facturado|300100.00');
    expect(summary).toContain('De ellas, menores de RD$250,000.00|1');
  });

  it('the 608 is generated and declares the voided ticket, with the type the filer states', async () => {
    // «Error de digitación» is none of the DGII's ten types: the filer states it.
    await expect(returns.generate(organizationId, '608', { year: 2026, month: 10 })).rejects.toMatchObject({
      messageKey: 'compliance.report_608_annulment_type_missing',
    });
    const report = (await returns.generate(organizationId, '608', { year: 2026, month: 10 }, { tipoAnulacion: '04' })).body;
    expect(report).toContain('B0200000102|20261015|04');
    expect(report).not.toContain('B0200000101');
  });
});
