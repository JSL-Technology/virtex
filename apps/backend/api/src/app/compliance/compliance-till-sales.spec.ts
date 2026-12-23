import { DataSource } from 'typeorm';
import { ReturnsService } from './returns/returns.service';
import { ReturnDatasetFactory } from './returns/return-dataset';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource, purgeFiscalRecords } from '../common/database/testing/integration-db';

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
    await ds.query(`UPDATE organizations SET country = 'DO', tax_id = '199246756', fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`, [organizationId]);
    const sale = (ncf: string, status: string, voidReason: string | null) =>
      ds.query(
        `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type, void_reason, voided_at)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 100, 18, 118, 'cash', $3::pos_sales_status_enum, '2026-10-15T15:00:00Z', $4, 120, 2, $5, 'B02', $6,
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
      `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                              payments, amount_tendered, change_due, fiscal_number, fiscal_document_type)
       VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 300000, 54000, 354000, 'cash', 'PAID', '2026-10-16T15:00:00Z', $3, 354000, 0, 'B0200000103', 'B02')`,
      [organizationId, JSON.stringify([{ lineSubtotal: 300000, isService: false }]), JSON.stringify([{ method: 'cash', amount: 354000 }])],
    );

    returns = new ReturnsService(
      // By entity name: the class belongs to another module (verify:boundaries).
      ds.getRepository('Organization'),
      new ReturnDatasetFactory(
        ds,
        {} as never, // AccountBalancesService: a sales return reads no ledger
        // PurchaseFiscalRecordsRegistry: no purchase; the IT-1 is asked for them and finds none.
        { source: () => ({ fiscalDocuments: async () => [] }) } as never,
        {} as never, // PayrollFiscalRecordsRegistry: nor any payslip
      ),
      { lookupMany: async () => new Map() } as never, // TaxpayerRegistry: not loaded
    );
  });

  afterAll(async () => {
    await purgeFiscalRecords(ds, [
      [`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM pos_sale_returns WHERE organization_id = $1`, [organizationId]],
      [`DELETE FROM pos_shifts WHERE organization_id = $1`, [organizationId]],
    ]);
    await dropTestOrganization(ds, organizationId);
  });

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

  describe('a sale to a buyer who gave an RNC at the till (crédito fiscal)', () => {
    beforeAll(async () => {
      await ds.query(
        `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type, "customerName", customer_tax_id)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 100, 18, 118, 'cash', 'PAID', '2026-09-10T15:00:00Z', $3, 118, 0, 'B0100000001', 'B01',
                 'Comprador SRL', '199234561')`,
        [organizationId, JSON.stringify([{ lineSubtotal: 100, isService: false }]), JSON.stringify([{ method: 'cash', amount: 118 }])],
      );
    });

    it('is a 607 line of its own that names the buyer, whatever its amount', async () => {
      const report = (await returns.generate(organizationId, '607', { year: 2026, month: 9 })).body;
      const line = report.split('\r\n').find((record) => record.includes('B0100000001'));
      expect(line?.split('|').slice(0, 9)).toEqual(['199234561', '1', 'B0100000001', '', '1', '20260910', '', '100', '18']);
    });

    it('the table refuses a tax ID with no buyer named', async () => {
      await expect(
        ds.query(
          `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, payments,
                                  amount_tendered, change_due, customer_tax_id)
           VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', '[]', 0, 0, 0, 'cash', 'PAID', '[]', 0, 0, '199234561')`,
          [organizationId],
        ),
      ).rejects.toThrow(/CHK_pos_sales_buyer_named/);
    });
  });

  describe('documents issued on paper during a contingency, whose replacing e-CF the DGII rejected (R-03)', () => {
    beforeAll(async () => {
      const [contingency] = await ds.query(
        `INSERT INTO fiscal_contingencies (organization_id, country_code, scope, reason, started_at, ended_at)
         VALUES ($1, 'DO', 'TOTAL', 'QA', '2026-08-01T12:00:00Z', '2026-08-05T12:00:00Z') RETURNING id`,
        [organizationId],
      );
      const rejected = (column: string, id: string, replaces: string, number: string) =>
        ds.query(
          `INSERT INTO fiscal_submissions (organization_id, ${column}, country_code, regime, fiscal_number, document_type, status,
                                           replaces_fiscal_number, replaces_issued_on, contingency_id)
           VALUES ($1, $2, 'DO', 'DGII e-CF', $3, $4, 'REJECTED', $5, '2026-08-02', $6)`,
          [organizationId, id, number, number.slice(0, 3), replaces, contingency.id],
        );
      const [sale] = await ds.query(
        `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type, "customerName", customer_tax_id)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 100, 18, 118, 'cash', 'PAID', '2026-08-02T15:00:00Z', $3, 118, 0, 'B0100000301', 'B01',
                 'Comprador SRL', '199234561') RETURNING id`,
        [organizationId, JSON.stringify([{ lineSubtotal: 100, isService: false }]), JSON.stringify([{ method: 'cash', amount: 118 }])],
      );
      await rejected('pos_sale_id', sale.id, 'B0100000301', 'E310000000301');
      const [shift] = await ds.query(
        `INSERT INTO pos_shifts (organization_id, "terminalId", "userId", "openingBalance") VALUES ($1, 'QA-T2', gen_random_uuid(), 0) RETURNING id`,
        [organizationId],
      );
      const [note] = await ds.query(
        `INSERT INTO pos_sale_returns (fiscal_attributes, organization_id, pos_sale_id, shift_id, terminal_id, items, subtotal, tax, total, refund_method,
                                       full_return, reason, fiscal_number, fiscal_document_type, returned_by, created_at)
         VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA-T1', $4, 50, 9, 59, 'cash', false, 'Defectuoso', 'B0400000301', 'B04', gen_random_uuid(),
                 '2026-08-03T15:00:00Z') RETURNING id`,
        [organizationId, sale.id, shift.id, JSON.stringify([{ lineSubtotal: 50, isService: false }])],
      );
      await rejected('pos_sale_return_id', note.id, 'B0400000301', 'E340000000301');
      const [customer] = await ds.query(
        `INSERT INTO customers ("companyName", organization_id, "taxId") VALUES ('Cliente SRL', $1, '199234561') RETURNING id`,
        [organizationId],
      );
      const [invoice] = await ds.query(
        `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", "customerName", customer_tax_id, "issueDate", "dueDate", subtotal, tax, total,
                               total_in_base_currency, version, customer_id, status, fiscal_number, fiscal_document_type, issued_at, currency_code)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-0301', 'Cliente SRL', '199234561', '2026-08-02', '2026-08-02', 1000, 180, 1180, 1180, 1, $2, 'Pending',
                 'B0100000302', 'B01', '2026-08-02T16:00:00Z', 'DOP') RETURNING id`,
        [organizationId, customer.id],
      );
      await rejected('invoice_id', invoice.id, 'B0100000302', 'E310000000302');
    });

    it('are in the 607 under their paper numbers: the sale happened, and its comprobante is valid', async () => {
      const report = (await returns.generate(organizationId, '607', { year: 2026, month: 8 })).body;
      const lines = report.split('\r\n').filter((record) => /\|B0[14]\d{8}\|/.test(record));
      expect(lines.map((line) => line.split('|').slice(2, 4))).toEqual([
        ['B0100000302', ''],
        ['B0100000301', ''],
        ['B0400000301', 'B0100000301'],
      ]);
      expect(report).not.toContain('E3');
    });
  });

  describe('a till return’s credit note (audit 2026-12-10, #18)', () => {
    let saleId: string;
    let shiftId: string;
    beforeAll(async () => {
      [{ id: saleId }] = await ds.query(
        `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 200, 36, 236, 'cash', 'PAID', '2026-11-02T15:00:00Z', $3, 236, 0, 'B0200000201', 'B02') RETURNING id`,
        [organizationId, JSON.stringify([{ lineSubtotal: 200, isService: false }]), JSON.stringify([{ method: 'cash', amount: 236 }])],
      );
      [{ id: shiftId }] = await ds.query(
        `INSERT INTO pos_shifts (organization_id, "terminalId", "userId", "openingBalance") VALUES ($1, 'QA-T1', gen_random_uuid(), 0) RETURNING id`,
        [organizationId],
      );
      await ds.query(
        `INSERT INTO pos_sale_returns (fiscal_attributes, organization_id, pos_sale_id, shift_id, terminal_id, items, subtotal, tax, total, refund_method,
                                       full_return, reason, fiscal_number, fiscal_document_type, fiscal_sequence, fiscal_series,
                                       returned_by, created_at)
         VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA-T1', $4, 100, 18, 118, 'cash', false, 'Defectuoso', 'B0400000001', 'B04', 1, '', gen_random_uuid(),
                 '2026-11-05T15:00:00Z')`,
        [organizationId, saleId, shiftId, JSON.stringify([{ lineIndex: 0, quantity: 1, lineSubtotal: 100, lineTax: 18 }])],
      );
    });

    it('is a 607 line that cites the receipt it credits, without a buyer, as a note of a small consumo may', async () => {
      const report = (await returns.generate(organizationId, '607', { year: 2026, month: 11 })).body;
      const line = report.split('\r\n').find((record) => record.includes('B0400000001'));
      expect(line?.split('|').slice(0, 9)).toEqual(['', '', 'B0400000001', 'B0200000201', '1', '20261105', '', '100', '18']);
      // The small receipt itself goes to the consumer summary, not to a line.
      expect(report).not.toContain('|B0200000201|0');
    });

    it('the IT-1 draft refuses a month whose tickets do not say their rate, rather than call them exempt', async () => {
      await expect(returns.generate(organizationId, 'IT-1', { year: 2026, month: 11 })).rejects.toMatchObject({
        messageKey: 'compliance.report_it1_lines_missing',
      });
    });

    it('the IT-1 draft reads a timely return as less 18 % and a late one as box 9 (Reglamento 293-11, art. 8)', async () => {
      const [{ id: december }] = await ds.query(
        `INSERT INTO pos_sales (fiscal_attributes, organization_id, "terminalId", items, subtotal, tax, total, "paymentMethod", status, "createdAt",
                                payments, amount_tendered, change_due, fiscal_number, fiscal_document_type)
         VALUES ('{"tipoIngreso": "01"}', $1, 'QA-T1', $2, 300, 54, 354, 'cash', 'PAID', '2026-12-02T15:00:00Z', $3, 354, 0, 'B0200000301', 'B02') RETURNING id`,
        [
          organizationId,
          JSON.stringify([{ lineSubtotal: 300, lineTax: 54, taxRate: 0.18, isService: false }]),
          JSON.stringify([{ method: 'cash', amount: 354 }]),
        ],
      );
      const refund = (ncf: string, subtotal: number, tax: number, late: boolean, sequence: number) =>
        ds.query(
          `INSERT INTO pos_sale_returns (fiscal_attributes, organization_id, pos_sale_id, shift_id, terminal_id, items, subtotal, tax, total, refund_method,
                                         full_return, late, reason, fiscal_number, fiscal_document_type, fiscal_sequence, fiscal_series,
                                         returned_by, created_at)
           VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA-T1', $4, $5::numeric, $6::numeric, $5::numeric + $6::numeric, 'cash', false, $7, 'Defectuoso', $8, 'B04', $9, '',
                   gen_random_uuid(), '2026-12-10T15:00:00Z')`,
          [
            organizationId,
            late ? saleId : december,
            shiftId,
            JSON.stringify([{ lineIndex: 0, quantity: 1, taxRate: 0.18, lineSubtotal: subtotal, lineTax: tax }]),
            subtotal,
            tax,
            late,
            ncf,
            sequence,
          ],
        );
      await refund('B0400000302', 100, 18, false, 302);
      // Against November's ticket, more than thirty days later: the price only.
      await refund('B0400000303', 40, 0, true, 303);

      const draft = (await returns.generate(organizationId, 'IT-1', { year: 2026, month: 12 })).body.split('\r\n');
      expect(draft).toContain('2|Comprobantes de consumo (02 y 32)|1|300.00');
      expect(draft).toContain('4|Notas de crédito (04 y 34)|2|140.00');
      expect(draft).toContain('9|Otras operaciones (positivas): notas de crédito de más de 30 días|1|40.00');
      // 300 − 140 + 40, all of it taxed at 18 %: the late note reduces no rate.
      expect(draft).toContain('11|Total operaciones (1+2+3-4+5+6+7+8+9-10)||200.00');
      expect(draft).toContain('11|Gravadas al 18 %|200.00');
      expect(draft).toContain('16|ITBIS cobrado (18 % de la casilla 11)|36.00');
    });

    it('the table keeps its arithmetic: no late return with ITBIS, no total that is not subtotal plus tax', async () => {
      const insert = (subtotal: number, tax: number, total: number, late: boolean) =>
        ds.query(
          `INSERT INTO pos_sale_returns (fiscal_attributes, organization_id, pos_sale_id, shift_id, terminal_id, items, subtotal, tax, total, refund_method,
                                         full_return, late, reason, returned_by)
           VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA-T1', '[{"lineIndex":0}]', $4, $5, $6, 'cash', false, $7, 'Defectuoso', gen_random_uuid())`,
          [organizationId, saleId, shiftId, subtotal, tax, total, late],
        );
      await expect(insert(100, 18, 118, true)).rejects.toThrow(/CHK_pos_sale_returns_late_has_no_tax/);
      await expect(insert(100, 18, 120, false)).rejects.toThrow(/CHK_pos_sale_returns_amounts/);
    });
  });
});
