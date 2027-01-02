import { ReturnsService } from './returns/returns.service';
import { ReturnDatasetFactory } from './returns/return-dataset';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
  purgeFiscalRecords,
} from '../common/database/testing/integration-db';
import { createTestTaxpayer } from '../common/database/testing/test-taxpayer';

/**
 * The DGII sales returns, generated from the migrated schema (audit 2026-11-07, FAC-CMP-02).
 * The purchases side (606, 609) reads Purchasing's rows through its own provider and is run against
 * the schema in `accounts-payable/purchase-fiscal-records.integration.spec.ts`.
 *
 * `dr-reports.spec.ts` checks the record layout with hand-made documents; nothing ran the queries
 * that choose which documents a return declares — and a renamed column had already made the 607
 * and 608 fail for every tenant (FAC-CMP-01). Here each return reads real rows: issued, voided and
 * draft invoices, one of another month, a credit note, and a withholding a customer made. The
 * assertions are about selection and pairing, which is what only the database can get wrong.
 */
describeWithDb('DGII 607 / 608 against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  /** The company's RNC, drawn for this run: a fixed one is shared with other suites (`UQ_organizations_tax_id_country`). */
  let rnc: string;
  let returns: ReturnsService;
  const CUSTOMER_RNC = '131246753';
  let report: (kind: '607' | '608') => Promise<string[]>;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ id: organizationId, taxId: rnc } = await createTestTaxpayer(db.admin, 'dgii-reports'));
    await db.admin.query(`UPDATE organizations SET fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`, [organizationId]);
    const org = organizationId;
    const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;

    const customer = await one(
      `INSERT INTO customers (organization_id, "companyName", "taxId", country, identity_document_type_code, identity_document_country)
       VALUES ($1, 'QA Cliente Fiscal', $2, 'DO', 'RNC', 'DO') RETURNING id`,
      [org, CUSTOMER_RNC],
    );
    const invoice = (number: string, ncf: string | null, status: string, type: string, issueDate: string, original: string | null, extra: { voidReason?: string } = {}) =>
      one(
        `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", fiscal_number, "customerName", "issueDate", "dueDate", subtotal, tax, total,
                               total_in_base_currency, version, customer_id, status, type, original_invoice_id, customer_tax_id, customer_tax_id_type, customer_tax_id_country, void_reason, voided_at, currency_code)
         VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA Cliente Fiscal', $4, $4, 1000, 180, 1180, 1180, 1, $5, $6::invoices_status_enum, $7::invoices_type_enum, $8, $9, 'RNC', 'DO',
                 $10, CASE WHEN $6::text = 'Void' THEN now() END, 'DOP') RETURNING id`,
        [org, number, ncf, issueDate, customer, status, type, original, CUSTOMER_RNC, extra.voidReason ?? null],
      );
    const issued = await invoice('FAC-1', 'B0100000011', 'Pending', 'INVOICE', '2026-10-05', null);
    await invoice('FAC-2', 'B0100000012', 'Void', 'INVOICE', '2026-10-06', null, { voidReason: 'Errores de impresión' });
    await invoice('FAC-3', null, 'Draft', 'INVOICE', '2026-10-07', null);
    await invoice('FAC-4', 'B0100000099', 'Pending', 'INVOICE', '2026-09-30', null); // another month
    await invoice('NC-1', 'B0400000005', 'Credit Note', 'CREDIT_NOTE', '2026-10-20', issued);
    // Reversed in full by a credit note: still a sale of its month, with its note beside it.
    const reversed = await invoice('FAC-5', 'B0100000013', 'Void', 'INVOICE', '2026-10-08', null, { voidReason: 'Devolución total' });
    await db.admin.query(`UPDATE invoices SET cancellation_mode = 'CREDIT_NOTE' WHERE id = $1`, [reversed]);
    await invoice('NC-2', 'B0400000006', 'Credit Note', 'CREDIT_NOTE', '2026-10-21', reversed);
    // Annulled and reported, with the DGII reason chosen when it was annulled.
    const annulled = await invoice('FAC-6', 'B0100000014', 'Void', 'INVOICE', '2026-10-09', null, { voidReason: 'Error en el RNC del cliente' });
    await db.admin.query(`UPDATE invoices SET cancellation_mode = 'REPORTED', cancellation_reason_code = '04' WHERE id = $1`, [annulled]);

    // The customer withheld 30 % of the ITBIS and 10 % of income tax on FAC-1.
    const account = await one(
      `INSERT INTO accounts (organization_id, code, name, type, category, nature, version, effective_from)
       VALUES ($1, '1102', '{"es":"Banco"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 1, '2000-01-01') RETURNING id`,
      [org],
    );
    const bank = await one(`INSERT INTO bank_accounts (organization_id, name, currency_code, gl_account_id) VALUES ($1, 'QA Banco', 'DOP', $2) RETURNING id`, [org, account]);
    const payment = await one(
      `INSERT INTO customer_payments (organization_id, customer_id, payment_date, bank_account_id, total_amount, currency_code) VALUES ($1, $2, '2026-10-25', $3, 1026, 'DOP') RETURNING id`,
      [org, customer, bank],
    );
    await db.admin.query(
      `INSERT INTO customer_payment_lines (payment_id, invoice_id, amount, tax_withheld, income_tax_withheld) VALUES ($1, $2, 1026, 54, 100)`,
      [payment, issued],
    );

    returns = new ReturnsService(
      db.uow.getRepository('Organization'),
      new ReturnDatasetFactory(
        db.uow,
        {} as never, // AccountBalancesService: a sales return reads no ledger
        // PurchaseFiscalRecordsRegistry: the 606/609 are not run here, and the IT-1 sees no purchases.
        { source: () => ({ fiscalDocuments: async () => [] }) } as never,
        {} as never, // PayrollFiscalRecordsRegistry: nor any payslip
      ),
    );
    report = async (kind) => (await returns.generate(org, kind, { year: 2026, month: 10 })).body.split('\r\n');
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  afterAll(() => db?.close());

  it('607: issued invoices and notes of the month, the note paired with its invoice, the withholding on its line', () =>
    db.asTenant(organizationId, async () => {
      const [header, ...rows] = await report('607');
      expect(header).toBe(`607|${rnc}|202610|4`);
      const byNcf = new Map(rows.map((row) => [row.split('|')[2], row.split('|')]));
      // The invoice a credit note reversed is still declared, beside its note (FAC-INV-05): leaving
      // it out subtracted the sale twice. Not the annulled ones (608), not the draft, not September's.
      expect([...byNcf.keys()].sort()).toEqual(['B0100000011', 'B0100000013', 'B0400000005', 'B0400000006']);
      expect(byNcf.get('B0400000006')![3]).toBe('B0100000013');
      const invoiceRow = byNcf.get('B0100000011')!;
      expect(invoiceRow.slice(0, 2)).toEqual([CUSTOMER_RNC, '1']);
      expect(invoiceRow[5]).toBe('20261005');
      expect(invoiceRow[6]).toBe('20261025'); // withheld on the receipt's date
      expect(invoiceRow.slice(7, 9)).toEqual(['1000', '180']);
      expect(invoiceRow[9]).toBe('54'); // ITBIS withheld
      expect(invoiceRow[11]).toBe('100'); // income tax withheld
      expect(byNcf.get('B0400000005')![3]).toBe('B0100000011'); // «NCF modificado»
    }));

  it('608: only the annulled comprobantes of the month — never one a credit note reversed', () =>
    db.asTenant(organizationId, async () => {
      const [header, ...rows] = await report('608');
      expect(header.startsWith(`608|${rnc}|202610`)).toBe(true);
      const byNcf = new Map(rows.map((row) => [row.split('|')[0], row.split('|')]));
      expect([...byNcf.keys()].sort()).toEqual(['B0100000012', 'B0100000014']);
      expect(byNcf.get('B0100000012')![1]).toBe('20261006');
      // The code chosen at annulment, not one guessed from the reason's words.
      expect(byNcf.get('B0100000014')![2]).toBe('04');
    }));

  it('the database refuses a reason code outside the catalogue of the tenant\'s country', () =>
    db.asTenant(organizationId, async () => {
      const [target] = await db.admin.query(`SELECT id FROM invoices WHERE organization_id = $1 AND "invoiceNumber" = 'FAC-6'`, [organizationId]);
      await expect(db.admin.query(`UPDATE invoices SET cancellation_reason_code = '99' WHERE id = $1`, [target.id])).rejects.toMatchObject({
        constraint: 'CHK_invoices_cancellation_reason_code',
      });
      const elsewhere = await createTestOrganization(db.admin, 'reason-us');
      try {
        await db.admin.query(`UPDATE organizations SET country = 'US' WHERE id = $1`, [elsewhere]);
        const [customer] = await db.admin.query(`INSERT INTO customers (organization_id, "companyName") VALUES ($1, 'QA US') RETURNING id`, [elsewhere]);
        // A Dominican code means nothing to a company in the United States.
        await expect(
          db.admin.query(
            `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total,
                                   total_in_base_currency, version, customer_id, status, cancellation_reason_code, currency_code)
             VALUES ('{"tipoIngreso": "01"}', $1, 'INV-1', 'QA US', '2026-10-01', '2026-10-01', 1, 0, 1, 1, 1, $2, 'Void', '04', 'USD')`,
            [elsewhere, customer.id],
          ),
        ).rejects.toMatchObject({ constraint: 'CHK_invoices_cancellation_reason_code' });
      } finally {
        await deleteTestOrganizations(db.admin, elsewhere);
      }
    }));

  // FAC-CMP-03: a market without these formats is told so, with a 400 that names its country — never
  // a Dominican file, never a 500.
  describe('IT-1 draft: the lines and the thirty-day rule, as the invoices store them (audit 2026-12-10)', () => {
    beforeAll(async () => {
      const org = organizationId;
      // Each document is written with its lines in ONE transaction, as the application issues it: a
      // line added to an issued document afterwards is refused by the database
      // (IssuedInvoiceSnapshotImmutable1790131200000).
      type Line = [base: number, rate: number, treatment: string];
      const document = (number: string, ncf: string, type: string, issueDate: string, original: string | null, subtotal: number, tax: number, lines: Line[]) =>
        db.admin.transaction(async (manager) => {
          const id = (
          await manager.query(
            `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", fiscal_number, "customerName", "issueDate", "dueDate", subtotal, tax, total,
                                   total_in_base_currency, version, status, type, original_invoice_id, customer_tax_id, customer_tax_id_type, customer_tax_id_country, customer_id, currency_code)
             VALUES ('{"tipoIngreso": "01"}', $1, $2, $3, 'QA Cliente Fiscal', $4, $4, $5::numeric, $6::numeric, $5::numeric + $6::numeric, $5::numeric + $6::numeric, 1,
                     (CASE WHEN $7::text = 'CREDIT_NOTE' THEN 'Credit Note' ELSE 'Pending' END)::invoices_status_enum,
                     $7::invoices_type_enum, $8, $9, 'RNC', 'DO', (SELECT id FROM customers WHERE organization_id = $1 LIMIT 1), 'DOP') RETURNING id`,
            [org, number, ncf, issueDate, subtotal, tax, type, original, CUSTOMER_RNC],
          )
          )[0].id as string;
          for (const [base, rate, treatment] of lines) {
            await manager.query(
              `INSERT INTO invoice_line_item ("invoiceId", description, quantity, price, "taxRate", "taxAmount", line_subtotal, taxable_base, tax_treatment)
               VALUES ($1, 'QA', 1, $2::numeric, $3::numeric, round($2::numeric * $3::numeric, 2), $2::numeric, $2::numeric, $4::invoice_line_item_tax_treatment_enum)`,
              [id, base, rate, treatment],
            );
          }
          return id;
        });
      // September's sale; its note sixty-six days later gives the price back without the ITBIS.
      const september = await document('FAC-L1', 'B0100000021', 'INVOICE', '2026-09-15', null, 300, 54, [[300, 0.18, 'TAXED']]);
      await document('NC-L1', 'B0400000021', 'CREDIT_NOTE', '2026-11-20', september, 100, 0, [[100, 0, 'EXEMPT']]);
      // November's sale and a note on it ten days later, which does give the ITBIS back.
      const november = await document('FAC-L2', 'B0100000022', 'INVOICE', '2026-11-02', null, 1000, 180, [[1000, 0.18, 'TAXED']]);
      await document('NC-L2', 'B0400000022', 'CREDIT_NOTE', '2026-11-12', november, 200, 36, [[200, 0.18, 'TAXED']]);
    });

    it('counts the late note as a note, adds it back, and reduces the 18 % by the timely one only', () =>
      db.asTenant(organizationId, async () => {
        const draft = (await returns.generate(organizationId, 'IT-1', { year: 2026, month: 11 })).body.split('\r\n');
        // Anexo A: 1000 − (100 + 200) + 100.
        expect(draft).toContain('4|Notas de crédito (04 y 34)|2|300.00');
        expect(draft).toContain('9|Otras operaciones (positivas): notas de crédito de más de 30 días|1|100.00');
        expect(draft).toContain('11|Total operaciones (1+2+3-4+5+6+7+8+9-10)||800.00');
        expect(draft).toContain('43|Notas de crédito emitidas con más de 30 días desde la facturación (art. 338 CT)|100.00');
        // IT-1: everything taxed, 1000 − 200 at 18 %.
        expect(draft).toContain('10|Total operaciones gravadas (1-9)|800.00');
        expect(draft).toContain('11|Gravadas al 18 %|800.00');
        expect(draft).toContain('16|ITBIS cobrado (18 % de la casilla 11)|144.00');
      }));

    it('refuses October, whose invoices were stored without lines, rather than guess their split', () =>
      db.asTenant(organizationId, async () => {
        await expect(returns.generate(organizationId, 'IT-1', { year: 2026, month: 10 })).rejects.toMatchObject({
          messageKey: 'compliance.report_it1_lines_missing',
        });
      }));
  });

  /**
   * QA-02 (19-dic-2026): a document in dollars was declared in dollars — USD 100 of a payment abroad
   * went to the 606 and the 609 as «100.00», its USD 15 of ISR to the IR-17 as RD$15 where the books
   * held RD$952.50. A return reports in the books' currency, at the rate each document was booked at
   * (CT art. 293; Decreto 139-98, arts. 108-109; DGII, Consulta 23-2023).
   */
  describe('a document in another currency is declared in pesos, at its own rate (QA-02)', () => {
    let inPesos: ReturnsService;
    const usdBill = {
      kind: 'bill' as const,
      reference: 'INV-2026-1202',
      supplierName: 'Cloud Services Inc',
      supplierTaxId: '987654321',
      supplierCountry: 'US',
      fiscalNumber: 'B1700000001',
      supplierDocumentNumber: 'INV-2026-1202',
      modifiedFiscalNumber: null,
      date: '2026-12-19',
      paidOn: '2026-12-19',
      fiscalAttributes: { foreignServiceDetail: '24', foreignRelatedParty: '0', purchaseCategory: '02', isrRetentionType: '02' },
      paymentFiscalCode: '04',
      servicesAmount: 100,
      goodsAmount: 0,
      taxAmount: 0,
      taxWithheld: 0,
      taxProportional: 0,
      taxToCost: 0,
      withholdingRegimeCodes: [],
      incomeTaxWithheld: 15,
      exciseAmount: 0,
      otherTaxes: 0,
      serviceCharge: 0,
      total: 100,
      currencyCode: 'USD',
      exchangeRate: 63.5,
    };

    beforeAll(async () => {
      const org = organizationId;
      const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;
      const customer = await one(`SELECT id FROM customers WHERE organization_id = $1 LIMIT 1`, [org]);
      // USD 100 + 18 of ITBIS at 63.50: RD$6,350.00 + RD$1,143.00 = RD$7,493.00 in the books.
      const invoice = await db.admin.transaction(async (manager) => {
        const id = (
          await manager.query(
            `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", fiscal_number, "customerName", "issueDate", "dueDate", subtotal, tax, total,
                                   total_in_base_currency, exchange_rate, version, customer_id, status, type, customer_tax_id, customer_tax_id_type, customer_tax_id_country, currency_code)
             VALUES ('{"tipoIngreso": "01"}', $1, 'FAC-USD-1', 'B0100000031', 'QA Cliente Fiscal', '2026-12-10', '2026-12-10', 100, 18, 118,
                     7493, 63.5, 1, $2, 'Pending', 'INVOICE', $3, 'RNC', 'DO', 'USD') RETURNING id`,
            [org, customer, CUSTOMER_RNC],
          )
        )[0].id as string;
        await manager.query(
          `INSERT INTO invoice_line_item ("invoiceId", description, quantity, price, "taxRate", "taxAmount", line_subtotal, taxable_base, tax_treatment)
           VALUES ($1, 'QA USD', 1, 100, 0.18, 18, 100, 100, 'TAXED')`,
          [id],
        );
        return id;
      });
      // The customer paid in dollars on the 20th at 64.00 and withheld USD 5.40 of ITBIS: RD$345.60.
      const [bank] = await db.admin.query(`SELECT id FROM bank_accounts WHERE organization_id = $1 LIMIT 1`, [org]);
      const payment = await one(
        `INSERT INTO customer_payments (organization_id, customer_id, payment_date, bank_account_id, total_amount, currency_code, exchange_rate)
         VALUES ($1, $2, '2026-12-20', $3, 112.6, 'USD', 64) RETURNING id`,
        [org, customer, bank.id],
      );
      await db.admin.query(
        `INSERT INTO customer_payment_lines (payment_id, invoice_id, amount, tax_withheld, income_tax_withheld) VALUES ($1, $2, 112.6, 5.4, 0)`,
        [payment, invoice],
      );
      inPesos = new ReturnsService(
        db.uow.getRepository('Organization'),
        new ReturnDatasetFactory(
          db.uow,
          {} as never,
          { source: () => ({ fiscalDocuments: async () => [usdBill], foreignPurchases: async () => [usdBill] }) } as never,
          {} as never,
        ),
      );
    });

    const generate = async (kind: string) => (await inPesos.generate(organizationId, kind, { year: 2026, month: 12 })).body.split('\r\n');

    it('607: the invoice and the withholding on its receipt, in pesos', () =>
      db.asTenant(organizationId, async () => {
        const [, ...rows] = await generate('607');
        const row = rows.map((line) => line.split('|')).find((boxes) => boxes[2] === 'B0100000031')!;
        expect(row.slice(7, 9)).toEqual(['6350', '1143']);
        expect(row[9]).toBe('345.6'); // at the receipt's rate, the day the customer withheld it
      }));

    it('IT-1: the taxed sale in pesos', () =>
      db.asTenant(organizationId, async () => {
        const draft = await generate('IT-1');
        expect(draft).toContain('11|Gravadas al 18 %|6350.00');
      }));

    it('606 and 609: the payment abroad in pesos, its ISR at the bill’s rate', () =>
      db.asTenant(organizationId, async () => {
        const [, line606] = await generate('606');
        expect(line606.split('|')).toEqual(expect.arrayContaining(['6350', '952.5']));
        expect(line606.split('|')).not.toContain('100');
        const [, line609] = await generate('609');
        expect(line609.split('|').slice(9)).toEqual(['6350', '20261219', '6350', '952.5']);
      }));

    it('IR-17: the RD$952.50 the books hold, not RD$15', () =>
      db.asTenant(organizationId, async () => {
        const draft = (await generate('IR-17')).join('\n');
        expect(draft).toContain('952.50');
        expect(draft).not.toMatch(/\|15\.00(\||$)/m);
      }));
  });

  describe('623: what the State withheld, read from the receipts of the fiscal year', () => {
    const STATE_RNC = '401007551';
    beforeAll(async () => {
      const org = organizationId;
      const one = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params))[0].id as string;
      const ministry = await one(
        `INSERT INTO customers (organization_id, "companyName", "taxId", country, taxpayer_type, identity_document_type_code, identity_document_country)
         VALUES ($1, 'QA Ministerio', $2, 'DO', 'GOVERNMENT', 'RNC', 'DO') RETURNING id`,
        [org, STATE_RNC],
      );
      const invoice = await one(
        `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", fiscal_number, "customerName", "issueDate", "dueDate", subtotal, tax, total,
                               total_in_base_currency, version, customer_id, status, type, customer_tax_id, customer_tax_id_type, customer_tax_id_country, currency_code)
         VALUES ('{"tipoIngreso": "01"}', $1, 'FAC-G1', 'B1500000001', 'QA Ministerio', '2026-11-20', '2026-11-20', 10000, 1800, 11800, 11800, 1, $2,
                 'Paid'::invoices_status_enum, 'INVOICE'::invoices_type_enum, $3, 'RNC', 'DO', 'DOP') RETURNING id`,
        [org, ministry, STATE_RNC],
      );
      const [{ gl }] = await db.admin.query(`SELECT gl_account_id AS gl FROM bank_accounts WHERE organization_id = $1 LIMIT 1`, [org]);
      const bank = await one(
        `INSERT INTO bank_accounts (organization_id, name, bank_name, currency_code, gl_account_id)
         VALUES ($1, 'QA Reservas', 'Banco de Reservas', 'DOP', $2) RETURNING id`,
        [org, gl],
      );
      const receipt = (date: string, status: string) =>
        one(
          `INSERT INTO customer_payments (organization_id, customer_id, payment_date, bank_account_id, total_amount, payment_method, reference, status, currency_code)
           VALUES ($1, $2, $3, $4, 10760, 'BANK_TRANSFER', 'TRF-778899', $5::customer_payments_status_enum, 'DOP') RETURNING id`,
          [org, ministry, date, bank, status],
        );
      for (const [date, status] of [['2026-12-02', 'POSTED'], ['2026-12-03', 'VOID']] as const) {
        const id = await receipt(date, status);
        await db.admin.query(
          `INSERT INTO customer_payment_lines (payment_id, invoice_id, amount, tax_withheld, income_tax_withheld) VALUES ($1, $2, 10760, 540, 500)`,
          [id, invoice],
        );
      }
    });

    it('declares the State’s income-tax withholding of the year, dated by its receipt — not a company’s, not a voided one', () =>
      db.asTenant(organizationId, async () => {
        const generated = await returns.generate(organizationId, '623', { year: 2026, month: 12 });
        expect(generated.fileName).toMatch(/^DGII_623_\d{9,11}_202612\.txt$/);
        expect(generated.records).toBe(1);
        const [header, line, end] = generated.body.split('\r\n');
        expect(header).toBe('623' + rnc.padEnd(11) + '2026' + '3112' + '000000000001' + '0000000000500.00');
        expect(line).toBe(
          STATE_RNC + '202612' + '20261202' + '0000000000000500.00' + '0000000000TRF778899' + '      Transferencia' + ' '.repeat(23) + 'BANCO DE RESERVAS',
        );
        expect(end).toBe('');
      }));

    it('is asked for by the month the fiscal year closes', () =>
      db.asTenant(organizationId, async () => {
        await expect(returns.generate(organizationId, '623', { year: 2026, month: 11 })).rejects.toMatchObject({
          messageKey: 'compliance.return_closing_month_invalid',
        });
      }));
  });

  /**
   * QA-03 and QA-14 (19-dic-2026), against the schema: the IT-1 subtracted a credit note issued on
   * the rejected E310000000004, and counted e-CF the DGII never received with those it accepted
   * without telling them apart. The standing of each comprobante is the submission's, read here
   * from the rows the outbox writes.
   */
  describe('what the DGII holds: accepted, not received, and notes on a rejected e-CF (QA-03, QA-14, QA-05)', () => {
    beforeAll(async () => {
      const org = organizationId;
      const document = (number: string, ncf: string, type: string, original: string | null, subtotal: number, tax: number, status: string | null) =>
        db.admin.transaction(async (manager) => {
          const id = (
            await manager.query(
              `INSERT INTO invoices (fiscal_attributes, organization_id, "invoiceNumber", fiscal_number, fiscal_document_type, "customerName", "issueDate", "dueDate",
                                     subtotal, tax, total, total_in_base_currency, version, status, type, original_invoice_id, customer_tax_id, customer_tax_id_type, customer_tax_id_country, customer_id, currency_code)
               VALUES ('{"tipoIngreso": "01"}', $1, $2, $3::text, left($3::text, 3), 'QA Cliente Fiscal', '2027-01-10', '2027-01-10', $4::numeric, $5::numeric,
                       $4::numeric + $5::numeric, $4::numeric + $5::numeric, 1,
                       (CASE WHEN $6::text = 'CREDIT_NOTE' THEN 'Credit Note' ELSE 'Pending' END)::invoices_status_enum,
                       $6::invoices_type_enum, $7, $8, 'RNC', 'DO', (SELECT id FROM customers WHERE organization_id = $1 LIMIT 1), 'DOP') RETURNING id`,
              [org, number, ncf, subtotal, tax, type, original, CUSTOMER_RNC],
            )
          )[0].id as string;
          await manager.query(
            `INSERT INTO invoice_line_item ("invoiceId", description, quantity, price, "taxRate", "taxAmount", line_subtotal, taxable_base, tax_treatment)
             VALUES ($1, 'QA', 1, $2::numeric, 0.18, $3::numeric, $2::numeric, $2::numeric, 'TAXED')`,
            [id, subtotal, tax],
          );
          if (status) {
            await manager.query(
              `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status)
               VALUES ($1, $2, 'DO', 'DGII e-CF', $3::text, left($3::text, 3), $4::fiscal_submissions_status_enum)`,
              [org, id, ncf, status],
            );
          }
          return id;
        });
      await document('FAC-Q1', 'E310000000001', 'INVOICE', null, 10000, 1800, 'ACCEPTED');
      const rejected = await document('FAC-Q4', 'E310000000004', 'INVOICE', null, 20000, 3600, 'REJECTED');
      await document('NC-Q2', 'E340000000002', 'CREDIT_NOTE', rejected, 2500, 450, 'ACCEPTED');
      await document('FAC-Q3', 'E310000000003', 'INVOICE', null, 5000, 900, 'ERROR');
      // QA-05: refused by the rules before it left, and withdrawn. The DGII never had it and never
      // will: it is in no box, not even among those not received.
      await document('FAC-Q5', 'E310000000005', 'INVOICE', null, 4000, 720, 'WITHDRAWN');
    });

    afterAll(() =>
      purgeFiscalRecords(db.admin, [[`DELETE FROM fiscal_submissions WHERE organization_id = $1`, [organizationId]]]),
    );

    const draft = async () => (await returns.generate(organizationId, 'IT-1', { year: 2027, month: 1 })).body.split('\r\n');

    it('IT-1: neither the rejected invoice nor the note on it is in the boxes, and the note is named', () =>
      db.asTenant(organizationId, async () => {
        const rows = await draft();
        expect(rows).toContain('4|Notas de crédito (04 y 34)|0|0.00');
        expect(rows).toContain('11|Total operaciones (1+2+3-4+5+6+7+8+9-10)||15000.00');
        expect(rows).toContain('16|ITBIS cobrado (18 % de la casilla 11)|2700.00');
        expect(rows).toContain(
          '- 1 nota(s) modifica(n) un comprobante que la DGII rechazó y no se restan: E340000000002 (modifica E310000000004). Un e-CF rechazado no es válido y no está en ninguna declaración, así que la nota no tiene qué modificar. Reemite el comprobante corregido; la nota se declara cuando modifique uno válido.',
        );
      }));

    it('IT-1: what the DGII accepted apart from what it never received, which is named', () =>
      db.asTenant(organizationId, async () => {
        const rows = await draft();
        expect(rows).toContain('—|Aceptados por la DGII|1|10000.00|1800.00');
        expect(rows).toContain('—|No recibidos por la DGII: por transmitir, en contingencia o con error|1|5000.00|900.00');
        expect(rows.join('\n')).toContain('- 1 e-CF del período todavía no están aceptados por la DGII (5000.00 sin impuestos, 900.00 de ITBIS): E310000000003 (no recibido).');
      }));

    it('607: the note on the rejected e-CF is no line of it', () =>
      db.asTenant(organizationId, async () => {
        const body = (await returns.generate(organizationId, '607', { year: 2027, month: 1 })).body;
        expect(body).toContain('E310000000001');
        expect(body).not.toContain('E340000000002');
        expect(body).not.toContain('E310000000004');
        expect(body).not.toContain('E310000000005');
      }));
  });

  it('does not file a DGII format for a company of another market, and says so', async () => {
    const ecuador = await createTestOrganization(db.admin, 'dgii-ec');
    try {
      await db.admin.query(`UPDATE organizations SET country = 'EC' WHERE id = $1`, [ecuador]);
      // Asked by that company, in its own unit of work, as its request would be.
      await db.asTenant(ecuador, async () => {
        // The market has no such filing, so nothing is read and nothing is built: a plausible-looking
        // file that means nothing to the SRI is the worse answer, and it used to be produced until a
        // country check was written by hand at the top of each format.
        for (const code of ['606', '607', '608', '609']) {
          await expect(returns.generate(ecuador, code, { year: 2026, month: 10 })).rejects.toMatchObject({
            messageKey: 'compliance.return_not_filed_in_this_market',
            status: 404,
          });
        }
      });
    } finally {
      await deleteTestOrganizations(db.admin, ecuador);
    }
  });
});
