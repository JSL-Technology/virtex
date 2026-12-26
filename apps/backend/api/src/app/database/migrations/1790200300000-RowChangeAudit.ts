import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The database records every change to an audited table, whatever wrote it (AUDIT-010, ADR-0044).
 *
 * ## What was wrong
 *
 * The trail of document changes was written by `FinancialAuditSubscriber`, from TypeORM's entity
 * events. Those events see `save`, `insert` and `remove` on an entity. They do not see
 * `Repository.update()`, `QueryBuilder.update()`, a delete by criteria or SQL written by hand: a
 * bulk change of quote statuses, a fiscal submission that marks invoices as sent, or a correction
 * run in psql left no row. The header of the subscriber promised «every change to a financial
 * document leaves a row», and any future optimisation that moved a write to `update()` would have
 * lost its trail without anything failing.
 *
 * ## What changes
 *
 *   - One table, `public.audit_row_changes`. One row per row changed: when, the transaction, the company, the person,
 *     who impersonated them, the origin (`request POST /invoices/:id/issue`, `job`, or
 *     `sql:<role>@<application>` when no unit of work stamped one), the role the session acted as
 *     and the role that logged in, the table, the record's key, the operation, and the values: the
 *     whole row for INSERT and DELETE, the changed columns only (before and after) for UPDATE. A
 *     TRUNCATE is one row with key `*`.
 *   - Schema `audit`, with the capture's code and nothing else: nobody but its owner creates or
 *     replaces anything in it.
 *   - `audit.capture_row_change()`: AFTER INSERT/UPDATE/DELETE FOR EACH ROW and AFTER TRUNCATE on
 *     each table whose entity is `@Audited()`, in the same statement as the change. If the row
 *     cannot be written, the change fails with it: a change without its trail is not committed.
 *   - The person, the impersonator, the company and the origin are the four claims each unit of work
 *     stamps on its connection (ADR-0043). The database cannot know who is behind a request: what
 *     the application stamps is what it records. The roles it records cannot be forged: the one
 *     that logged in, and the one the session set, which it may only set to a role it belongs to.
 *   - Columns whose name says they hold a secret (`password`, `secret`, `token`, `hash`, `totp`,
 *     `private_key`, `api_key`, `certificate`, `cvv`, a `pin`) are recorded as changed and never
 *     copied: `"[redactado]"`.
 *
 * ## Who can do what
 *
 *   - The functions are SECURITY DEFINER, owned by `virtex_audit_capture`: a role nobody logs in
 *     as, without BYPASSRLS, that can insert into `audit_row_changes` (it has a policy for exactly
 *     that), read back the erasures recorded there, and read the ids of `organizations`. Nothing
 *     else.
 *   - `virtex_app` has SELECT on the table, under a policy: the rows of the current company. No
 *     INSERT, UPDATE, DELETE or TRUNCATE, no USAGE on the schema `audit` and no EXECUTE on the
 *     functions. It cannot drop or disable a trigger (it owns no table), replace a function (no
 *     CREATE on the schema), or set `session_replication_role` (only a superuser can): it cannot
 *     stop the capture, nor rewrite what was captured.
 *   - The table's privileges are set here and only here. A table created in `public` receives the
 *     application role's write privileges by default (`TenantRowLevelSecurity1789002100000`), so the
 *     migration revokes every privilege anybody was given on it, and grants the two above.
 *
 * ## Why in `public`
 *
 * The previous version refuses to start in a deployment where a table lives in a schema it does not
 * declare (its `TenantIsolationCheck`), and it recognises a company's table by its `tenant_isolation`
 * policy. With the trail in a schema of its own there was no way back: the previous image stopped at
 * boot with «tabla en un esquema que la aplicación no declara: audit.row_changes». The table lives
 * where both versions look, and its read policy — the one of any company's table, its rows for its
 * company — carries the name both know it by. The capture's code stays in `audit`.
 *
 * ## The company of a row
 *
 *   - A table with `organization_id`: the row's. A row of a company that no longer exists is not
 *     captured: deleting a company removes its rows by cascade, and copying each of them into the
 *     trail would keep there everything the erasure removes.
 *   - A table without it, under row-level security (a statement's lines, a movement between two
 *     companies): the company the connection acts for, since the policies let a connection change
 *     only that company's rows. Foreign-key cascades are the exception — PostgreSQL runs them past
 *     row-level security — and the only cascade that reaches into another company is deleting a
 *     company (`organizations` has no policy yet: 5e). So deleting a company is recorded once, by
 *     `audit.capture_tenant_erasure()`, AFTER DELETE on `organizations`; in a transaction that
 *     recorded one, the changes to these tables are not captured: neither the erased company's
 *     content nor a row under the wrong company.
 *   - A table without row-level security (the platform's payroll tables): no company.
 *   - What an erasure does to the trail the company already had is the retention decision
 *     `audit_logs` already defers to an operator (`TenantErasureCompleteness1789008100000`):
 *     `DELETE FROM audit_row_changes WHERE organization_id = $1`, as the migration role.
 *
 * ## Coexistence with the subscriber
 *
 * The audit's plan: the triggers live beside `FinancialAuditSubscriber`; once a verification has
 * compared both through a CI cycle, the subscriber goes. `row-change-audit.integration.spec.ts`
 * is that comparison: every row the subscriber writes has its row here, and the writes the
 * subscriber cannot see (update by criteria, SQL by hand) have theirs. The trail the product shows
 * still reads `audit_logs` until then.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data. It creates the role (if absent), the schema, the table, the functions
 *     and the triggers. From then on every write to an audited table also writes its row: one more
 *     INSERT per row changed, in the same statement.
 *   - It does not depend on the application version: the claims are stamped since ADR-0043, and a
 *     connection without them is recorded with origin `sql:<role>@<application>`.
 *   - `down` drops the triggers, the functions, the table and the schema, and revokes the grants:
 *     everything returns to its previous state, **and the rows captured are lost**. Before reverting
 *     in production, copy them (`COPY audit_row_changes TO …`). The role stays, as
 *     `virtex_inbound_lookup` does.
 */
export class RowChangeAudit1790200300000 implements MigrationInterface {
  name = 'RowChangeAudit1790200300000';

  /**
   * The tables of the entities declared `@Audited()` when this migration was written. A table
   * declared later gets its trigger in a migration of its own: `row-change-audit.integration.spec.ts`
   * fails while an audited table has none, or a table that is no longer audited still has one.
   */
  static readonly AUDITED_TABLES: readonly string[] = [
    'account_defaults', 'accounting_periods', 'accounts', 'approval_policy_steps', 'bank_accounts',
    'bank_statements', 'bank_transactions', 'bank_transfers', 'banks', 'branches', 'budget_lines',
    'budget_settings', 'budgets', 'collections_settings', 'compliance_settings', 'customer_payments', 'customers',
    'document_nodes', 'employee_compensations', 'employees', 'fixed_asset', 'fixed_asset_books',
    'fixed_asset_settings', 'intercompany_transactions', 'inventory_adjustments', 'invoices',
    'invoicing_settings', 'journals', 'ledger_settings', 'ledgers', 'number_series',
    'number_series_counters', 'organization_domains', 'organization_settings',
    'organization_subsidiaries', 'payment_batches', 'payment_methods', 'payroll_company_parameters',
    'payroll_concepts', 'payroll_income_tax_brackets', 'payroll_runs', 'payroll_statutory_contributions',
    'payroll_statutory_references', 'pos_sale_returns', 'pos_sales', 'pos_shifts', 'price_list_items', 'price_lists',
    'procurement_settings', 'products', 'purchase_agreements', 'purchase_order_receipts',
    'purchase_orders', 'purchase_requisitions', 'quotes', 'received_fiscal_documents', 'reconciliation_matches',
    'reconciliation_rules', 'replenishment_agent_settings', 'roles', 'security_policies',
    'supplier_quotes', 'suppliers', 'tax_jurisdictions', 'taxes', 'tenant_price_index_values',
    'tenant_withholding_regimes', 'user_branch_access', 'vendor_bills', 'vendor_debit_note',
    'vendor_payment', 'warehouses', 'workflow_definitions',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_audit_capture') THEN
          CREATE ROLE virtex_audit_capture NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`CREATE SCHEMA audit`);
    await queryRunner.query(`REVOKE ALL ON SCHEMA audit FROM PUBLIC`);
    await queryRunner.query(`
      CREATE TABLE public.audit_row_changes (
        id bigint GENERATED ALWAYS AS IDENTITY,
        occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
        transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
        organization_id uuid NULL,
        actor_user_id uuid NULL,
        impersonator_user_id uuid NULL,
        origin text NOT NULL,
        database_role text NOT NULL,
        session_role text NOT NULL DEFAULT session_user,
        table_name text NOT NULL,
        entity_id text NOT NULL,
        row_key jsonb NOT NULL,
        operation text NOT NULL,
        old_values jsonb NULL,
        new_values jsonb NULL,
        CONSTRAINT "PK_audit_row_changes" PRIMARY KEY (id),
        CONSTRAINT "CHK_audit_row_changes_operation" CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'))
      )
    `);
    // A record's history, and a company's changes by date.
    await queryRunner.query(`
      CREATE INDEX "IDX_audit_row_changes_record"
        ON public.audit_row_changes (organization_id, table_name, entity_id, occurred_at)
    `);
    await queryRunner.query(`CREATE INDEX "IDX_audit_row_changes_occurred_at" ON public.audit_row_changes USING brin (occurred_at)`);
    // The erasures of a transaction, which the capture asks about: a handful of rows ever.
    await queryRunner.query(`
      CREATE INDEX "IDX_audit_row_changes_erasures" ON public.audit_row_changes (transaction_id)
        WHERE table_name = 'organizations' AND operation = 'DELETE'
    `);

    // Whatever the defaults gave anybody on it (the application role's writes), and then only what
    // is granted below.
    await queryRunner.query(`
      DO $$
      DECLARE
        grantee text;
      BEGIN
        REVOKE ALL ON TABLE public.audit_row_changes FROM PUBLIC;
        REVOKE ALL ON SEQUENCE public.audit_row_changes_id_seq FROM PUBLIC;
        FOR grantee IN
          SELECT DISTINCT a.grantee::regrole::text
            FROM pg_class c, aclexplode(c.relacl) a
           WHERE c.oid IN ('public.audit_row_changes'::regclass, 'public.audit_row_changes_id_seq'::regclass)
             AND a.grantee <> 0 AND a.grantee <> c.relowner
        LOOP
          EXECUTE format('REVOKE ALL ON TABLE public.audit_row_changes FROM %s', grantee);
          EXECUTE format('REVOKE ALL ON SEQUENCE public.audit_row_changes_id_seq FROM %s', grantee);
        END LOOP;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE public.audit_row_changes ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE public.audit_row_changes FORCE ROW LEVEL SECURITY`);
    // The read of any company's table, under the name both versions know a company's table by. FOR
    // SELECT only: nobody but the capture writes here.
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON public.audit_row_changes FOR SELECT
        USING (organization_id = ${COMPANY})
    `);
    await queryRunner.query(`
      CREATE POLICY row_changes_capture ON public.audit_row_changes FOR INSERT TO virtex_audit_capture
        WITH CHECK (true)
    `);
    await queryRunner.query(`
      CREATE POLICY row_changes_capture_reads_erasures ON public.audit_row_changes FOR SELECT TO virtex_audit_capture
        USING (table_name = 'organizations' AND operation = 'DELETE')
    `);

    await queryRunner.query(`GRANT USAGE ON SCHEMA audit TO virtex_audit_capture`);
    await queryRunner.query(`GRANT INSERT, SELECT ON public.audit_row_changes TO virtex_audit_capture`);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_audit_capture`);
    await queryRunner.query(`GRANT SELECT (id) ON public.organizations TO virtex_audit_capture`);

    // The claims, read the same way by both functions. A value that is not a uuid is no claim.
    await queryRunner.query(`
      CREATE FUNCTION audit.claimed_uuid(setting text) RETURNS uuid
        LANGUAGE sql STABLE PARALLEL SAFE
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT CASE
                 WHEN current_setting(setting, true) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                 THEN current_setting(setting, true)::uuid
               END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION audit.change_origin() RETURNS text
        LANGUAGE sql STABLE PARALLEL SAFE
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT COALESCE(
                 NULLIF(current_setting('app.current_origin', true), ''),
                 'sql:' || session_user || COALESCE('@' || NULLIF(current_setting('application_name', true), ''), ''))
      $$
    `);
    // The role the session acts as: the one it set (SET ROLE, or `-c role=` at connection), else the
    // one that logged in. A SECURITY DEFINER function changes the user it runs as, not this setting,
    // so the capture still sees the session's.
    await queryRunner.query(`
      CREATE FUNCTION audit.acting_role() RETURNS text
        LANGUAGE sql STABLE PARALLEL SAFE
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT CASE WHEN current_setting('role') = 'none' THEN session_user::text ELSE current_setting('role') END
      $$
    `);
    // No SET clause, so the planner can inline it into the capture's query; the capture pins the
    // search path it runs under.
    await queryRunner.query(`
      CREATE FUNCTION audit.is_secret_column(name text) RETURNS boolean
        LANGUAGE sql IMMUTABLE PARALLEL SAFE
      AS $$
        SELECT name ~* '(password|passwd|secret|token|hash|totp|private_?key|api_?key|certificate|cvv)'
            OR name ~* '(^|_)pin(_|$)'
      $$
    `);

    await queryRunner.query(`
      CREATE FUNCTION audit.capture_row_change() RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        company_source constant text := TG_ARGV[0];
        key_columns constant text[] := string_to_array(TG_ARGV[1], ',');
        person constant uuid := audit.claimed_uuid('app.current_user_id');
        impersonator constant uuid := audit.claimed_uuid('app.current_impersonator_id');
        origin constant text := audit.change_origin();
        acting_role constant text := audit.acting_role();
        company uuid;
        old_row jsonb;
        new_row jsonb;
        the_row jsonb;
        before_values jsonb;
        after_values jsonb;
        key jsonb;
      BEGIN
        IF TG_OP = 'TRUNCATE' THEN
          -- It empties the table for every company: a platform event, recorded without one.
          INSERT INTO public.audit_row_changes
                 (organization_id, actor_user_id, impersonator_user_id, origin, database_role, table_name, entity_id,
                  row_key, operation)
          VALUES (NULL, person, impersonator, origin, acting_role, TG_TABLE_NAME, '*', '{}'::jsonb, 'TRUNCATE');
          RETURN NULL;
        END IF;

        IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
        IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
        the_row := COALESCE(new_row, old_row);

        IF company_source = 'column' THEN
          company := (the_row ->> 'organization_id')::uuid;
          -- A row of a company that no longer exists goes with its company: not a change to record.
          IF company IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = company) THEN
            RETURN NULL;
          END IF;
        ELSIF company_source = 'context' THEN
          -- A company was erased in this transaction: its cascades went past row-level security,
          -- so the connection's company says nothing about the rows they took.
          IF EXISTS (SELECT 1 FROM public.audit_row_changes r
                      WHERE r.table_name = 'organizations' AND r.operation = 'DELETE'
                        AND r.transaction_id = pg_current_xact_id()) THEN
            RETURN NULL;
          END IF;
          company := audit.claimed_uuid('app.current_organization');
        END IF;

        IF TG_OP = 'UPDATE' THEN
          SELECT jsonb_object_agg(n.key, o.value), jsonb_object_agg(n.key, n.value)
            INTO before_values, after_values
            FROM jsonb_each(new_row) n
            JOIN jsonb_each(old_row) o ON o.key = n.key
           WHERE n.value IS DISTINCT FROM o.value;
          -- An UPDATE that changed nothing changed nothing.
          IF after_values IS NULL THEN
            RETURN NULL;
          END IF;
        ELSIF TG_OP = 'INSERT' THEN
          after_values := new_row;
        ELSE
          before_values := old_row;
        END IF;

        -- A secret is recorded as changed, never copied.
        IF before_values IS NOT NULL THEN
          SELECT jsonb_object_agg(e.key, CASE WHEN audit.is_secret_column(e.key) THEN to_jsonb('[redactado]'::text) ELSE e.value END)
            INTO before_values FROM jsonb_each(before_values) e;
        END IF;
        IF after_values IS NOT NULL THEN
          SELECT jsonb_object_agg(e.key, CASE WHEN audit.is_secret_column(e.key) THEN to_jsonb('[redactado]'::text) ELSE e.value END)
            INTO after_values FROM jsonb_each(after_values) e;
        END IF;

        SELECT jsonb_object_agg(k, the_row -> k) INTO key FROM unnest(key_columns) AS k;

        INSERT INTO public.audit_row_changes
               (organization_id, actor_user_id, impersonator_user_id, origin, database_role, table_name, entity_id,
                row_key, operation, old_values, new_values)
        VALUES (company, person, impersonator, origin, acting_role, TG_TABLE_NAME,
                CASE WHEN cardinality(key_columns) = 1 THEN the_row ->> key_columns[1] ELSE key::text END,
                key, TG_OP, before_values, after_values);
        RETURN NULL;
      END
      $$
    `);
    // The erasure of a company, recorded once and without its content. Its company is none: the
    // company is gone, and the fact that it was erased is the platform's, not the trail the
    // operator may purge with it.
    await queryRunner.query(`
      CREATE FUNCTION audit.capture_tenant_erasure() RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        INSERT INTO public.audit_row_changes
               (organization_id, actor_user_id, impersonator_user_id, origin, database_role, table_name, entity_id,
                row_key, operation)
        VALUES (NULL, audit.claimed_uuid('app.current_user_id'), audit.claimed_uuid('app.current_impersonator_id'),
                audit.change_origin(), audit.acting_role(), TG_TABLE_NAME, OLD.id::text, jsonb_build_object('id', OLD.id),
                'DELETE');
        RETURN NULL;
      END
      $$
    `);
    for (const fn of [
      'capture_row_change()',
      'capture_tenant_erasure()',
      'claimed_uuid(text)',
      'change_origin()',
      'acting_role()',
      'is_secret_column(text)',
    ]) {
      await queryRunner.query(`ALTER FUNCTION audit.${fn} OWNER TO virtex_audit_capture`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION audit.${fn} FROM PUBLIC`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT ON public.audit_row_changes TO virtex_app;
        END IF;
      END
      $$
    `);

    // AFTER, so that only a delete that happened is recorded. Its row is written before the rows the
    // cascades took are offered to the capture: PostgreSQL fires a cascade's own triggers after the
    // triggers of the row that caused it (row-change-audit.integration.spec.ts proves it).
    await queryRunner.query(`
      CREATE TRIGGER audit_tenant_erasure AFTER DELETE ON public.organizations
        FOR EACH ROW EXECUTE FUNCTION audit.capture_tenant_erasure()
    `);

    for (const table of RowChangeAudit1790200300000.AUDITED_TABLES) {
      const [shape]: Array<{ has_company: boolean; rls: boolean; key_columns: string[] }> = await queryRunner.query(
        `SELECT EXISTS (
                  SELECT 1 FROM pg_attribute a
                   WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
                ) AS has_company,
                c.relrowsecurity AS rls,
                ARRAY(
                  SELECT a.attname::text
                    FROM pg_index i
                    JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position) ON true
                    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
                   WHERE i.indrelid = c.oid AND i.indisprimary
                   ORDER BY k.position
                ) AS key_columns
           FROM pg_class c
          WHERE c.oid = to_regclass($1)`,
        [`public.${table}`],
      );
      if (!shape) throw new Error(`RowChangeAudit: the audited table ${table} does not exist`);
      if (shape.key_columns.length === 0) throw new Error(`RowChangeAudit: ${table} has no primary key to name its rows by`);
      // Whose row it is: its own company, the company the connection acts for, or nobody's.
      const companySource = shape.has_company ? 'column' : shape.rls ? 'context' : 'none';
      const args = `'${companySource}', '${shape.key_columns.join(',')}'`;
      await queryRunner.query(`
        CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public."${table}"
          FOR EACH ROW EXECUTE FUNCTION audit.capture_row_change(${args})
      `);
      await queryRunner.query(`
        CREATE TRIGGER audit_row_truncate AFTER TRUNCATE ON public."${table}"
          FOR EACH STATEMENT EXECUTE FUNCTION audit.capture_row_change(${args})
      `);
    }
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of RowChangeAudit1790200300000.AUDITED_TABLES) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS audit_row_change ON public."${table}"`);
      await queryRunner.query(`DROP TRIGGER IF EXISTS audit_row_truncate ON public."${table}"`);
    }
    await queryRunner.query(`DROP TRIGGER IF EXISTS audit_tenant_erasure ON public.organizations`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.capture_row_change()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.capture_tenant_erasure()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.claimed_uuid(text)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.change_origin()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.acting_role()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit.is_secret_column(text)`);
    await queryRunner.query(`DROP TABLE IF EXISTS public.audit_row_changes`);
    await queryRunner.query(`DROP SCHEMA IF EXISTS audit`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_audit_capture') THEN
          REVOKE SELECT (id) ON public.organizations FROM virtex_audit_capture;
          REVOKE USAGE ON SCHEMA public FROM virtex_audit_capture;
        END IF;
      END
      $$
    `);
  }
}
