import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The engine's read contract learns installments (ARQ-11).
 *
 * The cash projection read one due date per open document and the payment-habit history measured
 * every receipt against it — the LAST due date. With payment terms in installments that was wrong
 * twice: the second half of a 50/50 invoice was projected to arrive with the first, and a customer
 * paying the first half on its day looked thirty days early. So:
 *
 *  - `ai_src_issued_invoices` and `ai_src_posted_bills` expose the document's `payment_schedule`
 *    (a new LAST column, so `CREATE OR REPLACE` keeps every existing one in place);
 *  - `ai_src_open_receivable_installments` and `ai_src_open_payable_installments` give one row per
 *    installment still owed, with what is still owed of it in the document's currency and in the
 *    books', by the same rule the API uses (`openInstallmentsOf`): payments settle the earliest
 *    installment first, and the schedule's own amounts are the base;
 *  - `ai_src_customer_receipts.due_date` and `ai_src_vendor_settlements.bill_due_date` become the
 *    due date of the installment each payment settled, by the same rule.
 *
 * A document issued before terms has no schedule: it is one installment on its due date, as before,
 * and every figure for it is unchanged.
 */

/**
 * One row per installment of `alias`, with the running total before it. `schedule`, `due` and
 * `balance` name that document's columns; a document without a schedule is one installment of its
 * balance on its due date.
 */
const installmentsOf = (schedule: string, due: string, balance: string) => `
  SELECT k."ord", k."due_date", k."amount",
         COALESCE(SUM(k."amount") OVER (ORDER BY k."ord" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS "before",
         SUM(k."amount") OVER () AS "base"
    FROM (
      SELECT t."ord"::int AS "ord", (t."line"->>'dueDate')::date AS "due_date", (t."line"->>'amount')::numeric AS "amount"
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${schedule}) = 'array' THEN ${schedule} ELSE '[]'::jsonb END)
             WITH ORDINALITY AS t("line", "ord")
      UNION ALL
      SELECT 1, ${due}::date, ${balance}
       WHERE ${schedule} IS NULL OR jsonb_typeof(${schedule}) <> 'array' OR jsonb_array_length(${schedule}) = 0
    ) k`;

/** What is still owed of an installment: the part of it the payments so far have not reached. */
const OWED = `LEAST(s."amount", GREATEST(0, s."before" + s."amount" - (s."base" - d."balance")))`;

const ISSUED_INVOICES = `
    SELECT i."organization_id", i."id", i."invoiceNumber" AS "invoice_number", i."issueDate" AS "issue_date",
           i."dueDate" AS "due_date", i."branch_id", i."customer_id", i."customerName" AS "customer_name",
           i."type"::text AS "type", i."total", i."total_in_base_currency", i."balance",
           (i."balance" * CASE WHEN i."total" > 0 THEN i."total_in_base_currency" / i."total" ELSE 1 END) AS "balance_in_base_currency",
           COALESCE(i."discount_total", 0) AS "discount_total", i."created_at",
           (SELECT COUNT(*) FROM "invoice_line_item" l WHERE l."invoiceId" = i."id") AS "line_count",
           i."payment_schedule"
      FROM "invoices" i
     WHERE i."status"::text NOT IN ('Draft', 'Void') AND i."voided_at" IS NULL`;

const POSTED_BILLS = `
    SELECT b."organization_id", b."id", b."vendor_id", s."name" AS "vendor_name", b."supplier_fiscal_number", b."date",
           b."dueDate" AS "due_date", b."total", b."total_in_base_currency", b."balance",
           (b."balance" * CASE WHEN b."total" > 0 THEN b."total_in_base_currency" / b."total" ELSE 1 END) AS "balance_in_base_currency",
           b."branch_id", b."purchase_order_id",
           b."payment_schedule"
      FROM "vendor_bills" b
      LEFT JOIN "suppliers" s ON s."id" = b."vendor_id"
     WHERE b."voided_at" IS NULL AND b."status"::text NOT IN ('VOID', 'REJECTED', 'DRAFT')`;

const OPEN_RECEIVABLE_INSTALLMENTS = `
    SELECT d."organization_id", d."id" AS "document_id", d."customer_id", d."customer_name", d."invoice_number",
           d."type", s."ord" AS "installment", s."due_date",
           ${OWED} AS "balance",
           ${OWED} * CASE WHEN d."balance" > 0 THEN d."balance_in_base_currency" / d."balance" ELSE 1 END AS "balance_in_base_currency"
      FROM "ai_src_issued_invoices" d
      CROSS JOIN LATERAL (${installmentsOf('d."payment_schedule"', 'd."due_date"', 'd."balance"')}) s
     WHERE d."balance" > 0 AND ${OWED} > 0`;

const OPEN_PAYABLE_INSTALLMENTS = `
    SELECT d."organization_id", d."id" AS "document_id", d."vendor_id", d."vendor_name", d."supplier_fiscal_number",
           s."ord" AS "installment", s."due_date",
           ${OWED} AS "balance",
           ${OWED} * CASE WHEN d."balance" > 0 THEN d."balance_in_base_currency" / d."balance" ELSE 1 END AS "balance_in_base_currency"
      FROM "ai_src_posted_bills" d
      CROSS JOIN LATERAL (${installmentsOf('d."payment_schedule"', 'd."due_date"', 'd."balance"')}) s
     WHERE d."balance" > 0 AND ${OWED} > 0`;

/**
 * The installment a payment settled: the first one the payments before it had not paid off.
 * `paidBefore` is what earlier payments on the same document came to.
 */
const settledInstallment = (schedule: string, due: string, total: string, paidBefore: string) => `
  COALESCE((
    SELECT s."due_date" FROM (${installmentsOf(schedule, due, total)}) s
     WHERE s."before" + s."amount" > ${paidBefore}
     ORDER BY s."ord" LIMIT 1), ${due}::date)`;

const CUSTOMER_RECEIPTS = `
    SELECT p."organization_id", i."customer_id", p."payment_date",
           ${settledInstallment('i."payment_schedule"', 'i."due_date"', 'i."total"', `COALESCE((
             SELECT SUM(e."amount") FROM "customer_payment_lines" e
               JOIN "ai_src_customer_payments" ep ON ep."id" = e."payment_id"
              WHERE e."invoice_id" = l."invoice_id"
                AND (ep."payment_date", ep."id", e."id") < (p."payment_date", p."id", l."id")), 0)`)} AS "due_date",
           l."amount"
      FROM "customer_payment_lines" l
      JOIN "ai_src_customer_payments" p ON p."id" = l."payment_id"
      JOIN "ai_src_issued_invoices" i ON i."id" = l."invoice_id"
     WHERE i."type" <> 'CREDIT_NOTE'`;

const VENDOR_SETTLEMENTS = `
    SELECT b."organization_id", b."id" AS "bill_id", b."vendor_id", b."branch_id", b."date" AS "bill_date",
           ${settledInstallment('b."payment_schedule"', 'b."dueDate"', 'b."total"', `COALESCE((
             SELECT SUM(e."amount") FROM "vendor_payment" e
               JOIN "payment_batches" eb ON eb."id" = e."payment_batch_id"
              WHERE e."vendor_bill_id" = vp."vendor_bill_id" AND eb."status"::text <> 'VOID' AND eb."voided_at" IS NULL
                AND (e."date", e."id") < (vp."date", vp."id")), 0)`)} AS "bill_due_date",
           CASE WHEN b."voided_at" IS NOT NULL OR b."status"::text = 'VOID' THEN 0 ELSE b."total" END AS "bill_total",
           vp."id" AS "payment_id", vp."date" AS "payment_date", vp."amount"
      FROM "vendor_payment" vp
      JOIN "vendor_bills" b ON b."id" = vp."vendor_bill_id"
      JOIN "payment_batches" pb ON pb."id" = vp."payment_batch_id"
     WHERE pb."status"::text <> 'VOID' AND pb."voided_at" IS NULL`;

const NEW_VIEWS = ['ai_src_open_receivable_installments', 'ai_src_open_payable_installments'];

async function grant(q: QueryRunner, views: string[]): Promise<void> {
  const list = views.map((view) => `"${view}"`).join(', ');
  await q.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_ai_engine') THEN
        GRANT SELECT ON ${list} TO virtex_ai_engine;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        GRANT SELECT ON ${list} TO virtex_app;
      END IF;
    END
    $$;`);
}

const view = (name: string, body: string) =>
  `CREATE OR REPLACE VIEW "${name}" WITH (security_invoker = true) AS ${body}`;

export class InstallmentReadContract1789990000000 implements MigrationInterface {
  name = 'InstallmentReadContract1789990000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(view('ai_src_issued_invoices', ISSUED_INVOICES));
    await q.query(view('ai_src_posted_bills', POSTED_BILLS));
    await q.query(view('ai_src_open_receivable_installments', OPEN_RECEIVABLE_INSTALLMENTS));
    await q.query(view('ai_src_open_payable_installments', OPEN_PAYABLE_INSTALLMENTS));
    await q.query(view('ai_src_customer_receipts', CUSTOMER_RECEIPTS));
    await q.query(view('ai_src_vendor_settlements', VENDOR_SETTLEMENTS));
    await grant(q, NEW_VIEWS);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const name of [...NEW_VIEWS].reverse()) await q.query(`DROP VIEW IF EXISTS "${name}"`);
    // The receipts and settlements as they were: measured against the document's last due date.
    await q.query(
      view(
        'ai_src_customer_receipts',
        `SELECT p."organization_id", i."customer_id", p."payment_date", i."due_date", l."amount"
           FROM "customer_payment_lines" l
           JOIN "ai_src_customer_payments" p ON p."id" = l."payment_id"
           JOIN "ai_src_issued_invoices" i ON i."id" = l."invoice_id"
          WHERE i."type" <> 'CREDIT_NOTE'`,
      ),
    );
    await q.query(
      view(
        'ai_src_vendor_settlements',
        `SELECT b."organization_id", b."id" AS "bill_id", b."vendor_id", b."branch_id", b."date" AS "bill_date",
                b."dueDate" AS "bill_due_date",
                CASE WHEN b."voided_at" IS NOT NULL OR b."status"::text = 'VOID' THEN 0 ELSE b."total" END AS "bill_total",
                vp."id" AS "payment_id", vp."date" AS "payment_date", vp."amount"
           FROM "vendor_payment" vp
           JOIN "vendor_bills" b ON b."id" = vp."vendor_bill_id"
           JOIN "payment_batches" pb ON pb."id" = vp."payment_batch_id"
          WHERE pb."status"::text <> 'VOID' AND pb."voided_at" IS NULL`,
      ),
    );
    // A view cannot lose a column through CREATE OR REPLACE: the two base views are rebuilt, with
    // the views that read them.
    const dependents = ['ai_src_invoice_lines', 'ai_src_customer_receipts'];
    const saved: Record<string, string> = {};
    for (const name of dependents) {
      const [row] = await q.query(`SELECT pg_get_viewdef($1::regclass, true) AS "sql"`, [name]);
      saved[name] = row.sql;
    }
    for (const name of [...dependents].reverse()) await q.query(`DROP VIEW "${name}"`);
    await q.query(`DROP VIEW "ai_src_issued_invoices"`);
    await q.query(`DROP VIEW "ai_src_posted_bills"`);
    await q.query(view('ai_src_issued_invoices', ISSUED_INVOICES.replace(',\n           i."payment_schedule"', '')));
    await q.query(view('ai_src_posted_bills', POSTED_BILLS.replace(',\n           b."payment_schedule"', '')));
    for (const name of dependents) await q.query(view(name, saved[name]));
    await grant(q, ['ai_src_issued_invoices', 'ai_src_posted_bills', ...dependents]);
  }
}
