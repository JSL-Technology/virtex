/**
 * The two functions of the row trail that write to its table (RowChangeAudit1790200300000), by the
 * table they write to.
 *
 * RowChangeAudit1790200300000 created them writing to `public.audit_row_changes`, where the previous
 * version looked; RowChangesInTheAuditSchema1790203000000 moves the trail to `audit.row_changes` and
 * replaces them, and its down puts them back. Their text is the same in every case but the table:
 * PL/pgSQL keeps a function's body as written, so renaming the table does not reach it.
 */
type Statement = 'CREATE' | 'CREATE OR REPLACE';

/** `audit.capture_row_change()`: one row of the trail per row changed, in the same statement. */
export const captureRowChange = (
  statement: Statement,
  trail: string,
): string => `
      ${statement} FUNCTION audit.capture_row_change() RETURNS trigger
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
          INSERT INTO ${trail}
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
          IF EXISTS (SELECT 1 FROM ${trail} r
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

        INSERT INTO ${trail}
               (organization_id, actor_user_id, impersonator_user_id, origin, database_role, table_name, entity_id,
                row_key, operation, old_values, new_values)
        VALUES (company, person, impersonator, origin, acting_role, TG_TABLE_NAME,
                CASE WHEN cardinality(key_columns) = 1 THEN the_row ->> key_columns[1] ELSE key::text END,
                key, TG_OP, before_values, after_values);
        RETURN NULL;
      END
      $$
    `;

/** `audit.capture_tenant_erasure()`: the erasure of a company, once and without its content. */
export const captureTenantErasure = (
  statement: Statement,
  trail: string,
): string => `
      ${statement} FUNCTION audit.capture_tenant_erasure() RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        INSERT INTO ${trail}
               (organization_id, actor_user_id, impersonator_user_id, origin, database_role, table_name, entity_id,
                row_key, operation)
        VALUES (NULL, audit.claimed_uuid('app.current_user_id'), audit.claimed_uuid('app.current_impersonator_id'),
                audit.change_origin(), audit.acting_role(), TG_TABLE_NAME, OLD.id::text, jsonb_build_object('id', OLD.id),
                'DELETE');
        RETURN NULL;
      END
      $$
    `;
