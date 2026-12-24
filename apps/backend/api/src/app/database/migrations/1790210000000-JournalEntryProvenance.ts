import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Where a journal entry came from, who wrote it, whom each line concerns and in what order its lines
 * were written — as columns, not as something read out of another field (audit 2026-12-21: C-14, C-08,
 * C-40, C-01).
 *
 * ## What was wrong
 *
 * An entry's document was guessed from the text of its idempotency key, which only nine of some
 * thirty posting paths wrote; the rest could not name theirs. A receivable moved without saying
 * which customer. Lines had no order, so a report listed them however the planner returned them.
 *
 * ## What this adds
 *
 *  - `journal_entries.source_type` / `source_id`: the document. Together or not at all. A document is
 *    any of thirty kinds, so it cannot be a foreign key; it is written by the posting contract, which
 *    does not compile without it, held immutable by the guard below, and never null on an entry the
 *    system posted (`virtex_guard_entry_provenance`).
 *  - `journal_entries.created_by_user_id`: who wrote it, apart from who posted it. Nobody approves
 *    what they wrote themselves.
 *  - `journal_entry_lines.customer_id` / `supplier_id`: real foreign keys, at most one per line.
 *  - `journal_entry_lines.line_number`.
 *
 * ## Existing entries
 *
 * Backfilled from the documents, which already name their entries. What no document names (an entry
 * older than the link) stays null: a guess written into the books would be worse than a blank. No
 * amount, account, date or number changes.
 *
 * The backfill runs BEFORE the guards learn about these columns; from then on they cannot change on a
 * posted entry.
 */
export class JournalEntryProvenance1790210000000 implements MigrationInterface {
  name = 'JournalEntryProvenance1790210000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "journal_entries"
        ADD COLUMN IF NOT EXISTS "source_type" character varying(40),
        ADD COLUMN IF NOT EXISTS "source_id" uuid,
        ADD COLUMN IF NOT EXISTS "created_by_user_id" uuid
    `);
    await q.query(`
      ALTER TABLE "journal_entry_lines"
        ADD COLUMN IF NOT EXISTS "line_number" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "customer_id" uuid,
        ADD COLUMN IF NOT EXISTS "supplier_id" uuid
    `);

    // The document's own reference to its entries: [table, entry columns, type, document id column].
    const documents: ReadonlyArray<readonly [string, readonly string[], string, string]> = [
      ['invoices', ['journal_entry_id', 'cost_journal_entry_id', 'cancellation_journal_entry_id', 'cancellation_cost_journal_entry_id'], 'SALES_INVOICE', 'id'],
      ['customer_payments', ['journal_entry_id', 'reversal_journal_entry_id'], 'CUSTOMER_PAYMENT', 'id'],
      ['pos_sales', ['journal_entry_id', 'cost_journal_entry_id'], 'POS_SALE', 'id'],
      ['pos_sale_returns', ['journal_entry_id', 'cost_journal_entry_id'], 'POS_RETURN', 'id'],
      ['pos_shifts', ['variance_journal_entry_id'], 'POS_SHIFT', 'id'],
      ['vendor_bills', ['journal_entry_id', 'reversal_journal_entry_id'], 'VENDOR_BILL', 'id'],
      ['vendor_debit_note', ['journal_entry_id', 'reversal_journal_entry_id'], 'VENDOR_DEBIT_NOTE', 'id'],
      ['payment_batches', ['journal_entry_id', 'reversal_journal_entry_id'], 'VENDOR_PAYMENT', 'id'],
      ['purchase_order_receipts', ['journal_entry_id', 'reversal_journal_entry_id'], 'GOODS_RECEIPT', 'id'],
      ['purchase_returns', ['journal_entry_id'], 'PURCHASE_RETURN', 'id'],
      ['landed_cost_allocations', ['journal_entry_id', 'reversal_journal_entry_id'], 'LANDED_COST', 'id'],
      ['inventory_adjustments', ['journal_entry_id'], 'INVENTORY_ADJUSTMENT', 'id'],
      ['production_reports', ['journal_entry_id'], 'PRODUCTION_REPORT', 'id'],
      ['payroll_runs', ['journal_entry_id', 'payment_journal_entry_id'], 'PAYROLL_RUN', 'id'],
      ['bank_accounts', ['opening_journal_entry_id'], 'BANK_ACCOUNT', 'id'],
      ['bank_transfers', ['journal_entry_id'], 'BANK_TRANSFER', 'id'],
      ['fixed_asset', ['disposal_journal_entry_id'], 'FIXED_ASSET', 'id'],
      ['fixed_asset_events', ['journal_entry_id', 'void_journal_entry_id'], 'FIXED_ASSET', 'fixed_asset_id'],
      ['fixed_asset_depreciations', ['journal_entry_id'], 'DEPRECIATION_RUN', 'run_id'],
      ['inflation_adjustment_runs', ['journal_entry_id', 'reversal_entry_id'], 'INFLATION_ADJUSTMENT', 'id'],
      ['intercompany_transactions', ['source_journal_entry_id', 'destination_journal_entry_id'], 'INTERCOMPANY_TRANSACTION', 'id'],
      ['proposed_audit_adjustments', ['journal_entry_id'], 'AUDIT_ADJUSTMENT', 'id'],
    ];
    for (const [table, columns, type, idColumn] of documents) {
      for (const column of columns) {
        await q.query(`
          UPDATE "journal_entries" e
             SET "source_type" = '${type}', "source_id" = d."${idColumn}"
            FROM "${table}" d
           WHERE d."${column}" = e."id" AND d."${idColumn}" IS NOT NULL
             AND e."source_type" IS NULL AND e."system_reason" IS NOT NULL
        `);
      }
    }

    // What no document points at, but its own key or reason names exactly.
    await q.query(`
      UPDATE "journal_entries"
         SET "source_type" = 'RECURRING_ENTRY', "source_id" = split_part("idempotency_key", ':', 2)::uuid
       WHERE "source_type" IS NULL AND "system_reason" = 'recurring-entry'
         AND "idempotency_key" ~ '^recurring:[0-9a-f-]{36}:'
    `);
    await q.query(`
      UPDATE "journal_entries"
         SET "source_type" = 'BANK_STATEMENT', "source_id" = split_part("system_reason", ':', 2)::uuid
       WHERE "source_type" IS NULL AND "system_reason" ~ '^bank-reconciliation:[0-9a-f-]{36}$'
    `);
    await q.query(`
      UPDATE "journal_entries"
         SET "source_type" = 'FIXED_ASSET', "source_id" = split_part("idempotency_key", ':', 2)::uuid
       WHERE "source_type" IS NULL
         AND "idempotency_key" ~ '^fixed-asset-(acquisition|event|disposal):[0-9a-f-]{36}'
    `);
    await q.query(`
      UPDATE "journal_entries"
         SET "source_type" = 'PRODUCT', "source_id" = split_part("idempotency_key", ':', 2)::uuid
       WHERE "source_type" IS NULL AND "idempotency_key" ~ '^product:[0-9a-f-]{36}'
    `);
    // An opening balances file has no row of its own: the document is the content, under the id the
    // import derives from it (`opening-balances-data-transfer.provider.ts`).
    await q.query(`
      UPDATE "journal_entries" e
         SET "source_type" = 'OPENING_BALANCES',
             "source_id" = (substr(k.hex, 1, 8) || '-' || substr(k.hex, 9, 4) || '-8' || substr(k.hex, 14, 3)
                            || '-a' || substr(k.hex, 18, 3) || '-' || substr(k.hex, 21, 12))::uuid
        FROM (SELECT "id", encode(sha256(convert_to("idempotency_key", 'UTF8')), 'hex') AS hex
                FROM "journal_entries" WHERE "system_reason" = 'opening-balances-import' AND "idempotency_key" IS NOT NULL) k
       WHERE k."id" = e."id" AND e."source_type" IS NULL
    `);
    // The transfer of a year's result, and of an audit adjustment's effect on it, belong to the year
    // they close. Any other transfer closed a month, when months were closed that way: one dated on
    // the year's last day closed its last month.
    await q.query(`
      UPDATE "journal_entries" e
         SET "source_type" = 'FISCAL_YEAR', "source_id" = y."id"
        FROM "fiscal_years" y
       WHERE e."source_type" IS NULL AND y."organization_id" = e."organization_id"
         AND (y."closing_journal_entry_id" = e."id"
              OR (e."system_reason" = 'audit-adjustment-result-transfer' AND y."end_date" = e."date"))
    `);
    await q.query(`
      UPDATE "journal_entries" e
         SET "source_type" = 'ACCOUNTING_PERIOD', "source_id" = p."id"
        FROM "accounting_periods" p
       WHERE e."source_type" IS NULL AND e."system_reason" IN ('result-transfer', 'fx-revaluation')
         AND p."organization_id" = e."organization_id" AND e."date" BETWEEN p."start_date" AND p."end_date"
    `);
    // A reversal is of the document its original is of; of the entry itself when a person wrote it.
    await q.query(`
      UPDATE "journal_entries" r
         SET "source_type" = COALESCE(o."source_type", 'JOURNAL_ENTRY'),
             "source_id" = COALESCE(o."source_id", o."id")
        FROM "journal_entries" o
       WHERE r."reverses_entry_id" = o."id" AND r."source_type" IS NULL
    `);

    // Whoever submitted it for approval wrote it; without a request, whoever posted it did. An entry
    // the system posted has no author.
    await q.query(`
      UPDATE "journal_entries" e
         SET "created_by_user_id" = COALESCE(
               (SELECT a."requested_by_user_id" FROM "approval_requests" a
                 WHERE a."documentId" = e."id" AND a."organization_id" = e."organization_id"
                 ORDER BY a."id" LIMIT 1),
               e."posted_by_user_id")
       WHERE e."system_reason" IS NULL
    `);

    // The order the lines were written in is the order they are stored in.
    await q.query(`
      UPDATE "journal_entry_lines" l SET "line_number" = n.position
        FROM (SELECT "id", row_number() OVER (PARTITION BY "journal_entry_id" ORDER BY ctid) AS position
                FROM "journal_entry_lines") n
       WHERE n."id" = l."id"
    `);

    // Whom the receivable or the payable is with: the document says so. A payment batch that paid
    // several suppliers in one line cannot be attributed and stays blank.
    await q.query(`
      UPDATE "journal_entry_lines" l SET "customer_id" = d.customer_id
        FROM "journal_entries" e
        JOIN (SELECT 'SALES_INVOICE' AS type, "id", "customer_id" FROM "invoices"
              UNION ALL SELECT 'CUSTOMER_PAYMENT', "id", "customer_id" FROM "customer_payments") d
          ON d.type = e."source_type" AND d."id" = e."source_id",
             "accounts" a, "organization_settings" s
       WHERE e."id" = l."journal_entry_id" AND d.customer_id IS NOT NULL
         AND a."id" = l."account_id" AND s."organization_id" = e."organization_id"
         AND (a."system_role" IN ('ACCOUNTS_RECEIVABLE', 'CUSTOMER_ADVANCES')
              OR a."id" IN (s."default_accounts_receivable_id", s."default_customer_advances_account_id"))
    `);
    await q.query(`
      UPDATE "journal_entry_lines" l SET "supplier_id" = d.supplier_id
        FROM "journal_entries" e
        JOIN (SELECT 'VENDOR_BILL' AS type, "id", "vendor_id" AS supplier_id FROM "vendor_bills"
              UNION ALL
              SELECT 'VENDOR_DEBIT_NOTE', n."id", b."vendor_id"
                FROM "vendor_debit_note" n JOIN "vendor_bills" b ON b."id" = n."vendor_bill_id"
              UNION ALL
              SELECT 'VENDOR_PAYMENT', p."payment_batch_id", min(b."vendor_id"::text)::uuid
                FROM "vendor_payment" p JOIN "vendor_bills" b ON b."id" = p."vendor_bill_id"
               WHERE p."payment_batch_id" IS NOT NULL
               GROUP BY p."payment_batch_id" HAVING count(DISTINCT b."vendor_id") = 1) d
          ON d.type = e."source_type" AND d."id" = e."source_id",
             "accounts" a, "organization_settings" s
       WHERE e."id" = l."journal_entry_id" AND d.supplier_id IS NOT NULL
         AND a."id" = l."account_id" AND s."organization_id" = e."organization_id"
         AND (a."system_role" = 'ACCOUNTS_PAYABLE' OR a."id" = s."default_accounts_payable_id")
    `);

    // A row this transaction updates twice queues its deferred keys, and no table can be altered with
    // checks pending. None can fail: no key, amount or account has changed.
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    await q.query(`
      ALTER TABLE "journal_entries" ADD CONSTRAINT "CHK_journal_entries_source" CHECK (
        ("source_type" IS NULL AND "source_id" IS NULL)
        OR ("source_type" IS NOT NULL AND "source_id" IS NOT NULL AND "source_type" ~ '^[A-Z][A-Z_]*$'))
    `);
    await q.query(`
      ALTER TABLE "journal_entry_lines"
        ADD CONSTRAINT "CHK_journal_entry_lines_one_party" CHECK ("customer_id" IS NULL OR "supplier_id" IS NULL),
        ADD CONSTRAINT "FK_journal_entry_lines_customer" FOREIGN KEY ("customer_id")
          REFERENCES "customers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
        ADD CONSTRAINT "FK_journal_entry_lines_supplier" FOREIGN KEY ("supplier_id")
          REFERENCES "suppliers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_journal_entries_org_source"
        ON "journal_entries" ("organization_id", "source_type", "source_id") WHERE "source_type" IS NOT NULL
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_journal_entry_lines_customer"
        ON "journal_entry_lines" ("customer_id") WHERE "customer_id" IS NOT NULL
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_journal_entry_lines_supplier"
        ON "journal_entry_lines" ("supplier_id") WHERE "supplier_id" IS NOT NULL
    `);

    await q.query(entryGuard(true));
    await q.query(lineGuard(true));

    // The type and the origin of an entry are the server's to say, and the database holds it to that:
    // a special type without a system process behind it is how an expense disappeared from the income
    // statement (C-01), and a system posting that does not say what it accounts for cannot be traced
    // (C-14). A trigger on the write and not a CHECK: the rows that already break the rule must still
    // accept being marked as reversed, which is how they are corrected.
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_entry_provenance"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."entryType" <> 'MANUAL' AND NEW."system_reason" IS NULL THEN
          RAISE EXCEPTION 'Un asiento de tipo % solo lo registra un proceso del sistema.', NEW."entryType"
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."system_reason" IS NOT NULL AND NEW."source_type" IS NULL THEN
          RAISE EXCEPTION 'El asiento que registra «%» no dice qué documento contabiliza.', NEW."system_reason"
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    await q.query(`DROP TRIGGER IF EXISTS "trg_journal_entries_provenance" ON "journal_entries"`);
    await q.query(`
      CREATE TRIGGER "trg_journal_entries_provenance"
      BEFORE INSERT OR UPDATE OF "entryType", "system_reason", "source_type" ON "journal_entries"
      FOR EACH ROW EXECUTE FUNCTION "virtex_guard_entry_provenance"()
    `);

    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS "trg_journal_entries_provenance" ON "journal_entries"`);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_guard_entry_provenance"()`);
    await q.query(entryGuard(false));
    await q.query(lineGuard(false));
    await q.query(`DROP INDEX IF EXISTS "IDX_journal_entry_lines_supplier"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_journal_entry_lines_customer"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_journal_entries_org_source"`);
    await q.query(`
      ALTER TABLE "journal_entry_lines"
        DROP CONSTRAINT IF EXISTS "FK_journal_entry_lines_supplier",
        DROP CONSTRAINT IF EXISTS "FK_journal_entry_lines_customer",
        DROP CONSTRAINT IF EXISTS "CHK_journal_entry_lines_one_party",
        DROP COLUMN IF EXISTS "supplier_id",
        DROP COLUMN IF EXISTS "customer_id",
        DROP COLUMN IF EXISTS "line_number"
    `);
    await q.query(`
      ALTER TABLE "journal_entries"
        DROP CONSTRAINT IF EXISTS "CHK_journal_entries_source",
        DROP COLUMN IF EXISTS "created_by_user_id",
        DROP COLUMN IF EXISTS "source_id",
        DROP COLUMN IF EXISTS "source_type"
    `);
  }
}

/** The guard of LedgerImmutabilityHardening, with or without the columns this migration adds. */
function entryGuard(withProvenance: boolean): string {
  return `
    CREATE OR REPLACE FUNCTION "virtex_guard_posted_entry_update"() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD."status" NOT IN ('Posted', 'Modified', 'Void') THEN
        RETURN NEW;
      END IF;

      IF NEW."status" IS DISTINCT FROM OLD."status" THEN
        IF NOT (OLD."status" = 'Posted' AND NEW."status" = 'Modified' AND NEW."modified_to_entry_id" IS NOT NULL) THEN
          RAISE EXCEPTION 'Un asiento contabilizado no puede cambiar de estado % a %. Se corrige con una reversión.',
            OLD."status", NEW."status"
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;

      IF NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
         OR NEW."ledger_id"       IS DISTINCT FROM OLD."ledger_id"
         OR NEW."journal_id"      IS DISTINCT FROM OLD."journal_id"
         OR NEW."date"            IS DISTINCT FROM OLD."date"
         OR NEW."entry_number"    IS DISTINCT FROM OLD."entry_number"
         OR NEW."currency_code"   IS DISTINCT FROM OLD."currency_code"
         OR NEW."exchange_rate"   IS DISTINCT FROM OLD."exchange_rate"
         OR NEW."entryType"       IS DISTINCT FROM OLD."entryType"
         OR NEW."posted_by_user_id" IS DISTINCT FROM OLD."posted_by_user_id"
         OR NEW."posted_at"       IS DISTINCT FROM OLD."posted_at"
         OR NEW."description"     IS DISTINCT FROM OLD."description"
         OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key"
         OR NEW."system_reason"   IS DISTINCT FROM OLD."system_reason"
         OR NEW."reverses_entry_id" IS DISTINCT FROM OLD."reverses_entry_id"
         OR NEW."modified_from_entry_id" IS DISTINCT FROM OLD."modified_from_entry_id"
         ${withProvenance ? `OR NEW."source_type"     IS DISTINCT FROM OLD."source_type"
         OR NEW."source_id"       IS DISTINCT FROM OLD."source_id"
         OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"` : ''}
         OR NEW."affects_opening_balance" IS DISTINCT FROM OLD."affects_opening_balance" THEN
        RAISE EXCEPTION
          'No se puede modificar un asiento contabilizado (%). Corrija mediante reversión y un asiento nuevo.',
          COALESCE(OLD."entry_number", OLD."id"::text)
          USING ERRCODE = 'check_violation';
      END IF;

      IF OLD."is_reversed" AND NOT NEW."is_reversed" THEN
        RAISE EXCEPTION 'La reversión del asiento % no puede deshacerse.', COALESCE(OLD."entry_number", OLD."id"::text)
          USING ERRCODE = 'check_violation';
      END IF;

      IF OLD."modified_to_entry_id" IS NOT NULL
         AND NEW."modified_to_entry_id" IS DISTINCT FROM OLD."modified_to_entry_id" THEN
        RAISE EXCEPTION 'El asiento % ya fue reemplazado; el enlace no cambia.', COALESCE(OLD."entry_number", OLD."id"::text)
          USING ERRCODE = 'check_violation';
      END IF;

      RETURN NEW;
    END;
    $$;
  `;
}

/** The line guard of LedgerInvariants, with or without the columns this migration adds. */
function lineGuard(withProvenance: boolean): string {
  return `
    CREATE OR REPLACE FUNCTION "virtex_guard_posted_line_update"() RETURNS trigger
    LANGUAGE plpgsql AS $$
    DECLARE
      v_status text;
    BEGIN
      SELECT "status" INTO v_status
      FROM "journal_entries" WHERE "id" = OLD."journal_entry_id";

      IF v_status IS NULL OR v_status NOT IN ('Posted', 'Modified', 'Void') THEN
        RETURN NEW;
      END IF;

      IF NEW."journal_entry_id" IS DISTINCT FROM OLD."journal_entry_id"
         OR NEW."account_id"    IS DISTINCT FROM OLD."account_id"
         OR NEW."debit"         IS DISTINCT FROM OLD."debit"
         OR NEW."credit"        IS DISTINCT FROM OLD."credit"
         OR NEW."currency_code" IS DISTINCT FROM OLD."currency_code"
         OR NEW."exchange_rate" IS DISTINCT FROM OLD."exchange_rate"
         OR NEW."foreign_currency_debit"  IS DISTINCT FROM OLD."foreign_currency_debit"
         OR NEW."foreign_currency_credit" IS DISTINCT FROM OLD."foreign_currency_credit"
         ${withProvenance ? `OR NEW."line_number"   IS DISTINCT FROM OLD."line_number"
         OR NEW."customer_id"   IS DISTINCT FROM OLD."customer_id"
         OR NEW."supplier_id"   IS DISTINCT FROM OLD."supplier_id"` : ''}
         OR NEW."dimensions"    IS DISTINCT FROM OLD."dimensions" THEN
        RAISE EXCEPTION
          'No se puede modificar la línea % de un asiento contabilizado.', OLD."id"
          USING ERRCODE = 'check_violation';
      END IF;

      RETURN NEW;
    END;
    $$;
  `;
}
