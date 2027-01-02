import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  captureRowChange,
  captureTenantErasure,
} from './support/row-change-capture-1790200300000';

/**
 * The row trail lives with its capture, in `audit`, and every read policy has a name of its own
 * (contraction of RowChangeAudit1790200300000 and UserRowSecurity1790201900000).
 *
 * The trail stayed in `public` as `audit_row_changes`, and the company reads of it and of
 * `organization_people` carried the name `tenant_isolation`, only because the previous version
 * refused to start over a table in a schema it did not declare, and recognised a company's table by
 * that name. That version was never published.
 *
 *   - `public.audit_row_changes` becomes `audit.row_changes`, its sequence, key, check and indexes
 *     renamed with it. Moving a table is a change to the catalogue: no row is rewritten.
 *   - Its company read is `row_changes_company_read`, and `organization_people`'s is
 *     `organization_people_company_read`. Each says what it is; `tenant_isolation` is again only the
 *     generic policy of a company's table.
 *   - The two capture functions are replaced to write to the new name. PL/pgSQL keeps a body as
 *     written, so a rename does not reach it; their text is otherwise the same
 *     (`support/row-change-capture-1790200300000.ts`). Ownership and grants are kept: replacing a
 *     function does not change them.
 *   - `virtex_app` gets USAGE on `audit`, to read the trail it already had SELECT on. It has no
 *     EXECUTE on any function there and no CREATE on the schema: it can name the trail, nothing more.
 *
 * Down puts everything back where and as it was.
 */
export class RowChangesInTheAuditSchema1790203000000 implements MigrationInterface {
  name = 'RowChangesInTheAuditSchema1790203000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE public.audit_row_changes SET SCHEMA audit`);
    await q.query(`ALTER TABLE audit.audit_row_changes RENAME TO row_changes`);
    await q.query(
      `ALTER SEQUENCE audit.audit_row_changes_id_seq RENAME TO row_changes_id_seq`,
    );
    for (const [from, to] of CONSTRAINTS)
      await q.query(
        `ALTER TABLE audit.row_changes RENAME CONSTRAINT "${from}" TO "${to}"`,
      );
    for (const [from, to] of INDEXES)
      await q.query(`ALTER INDEX audit."${from}" RENAME TO "${to}"`);
    await q.query(
      `ALTER POLICY tenant_isolation ON audit.row_changes RENAME TO row_changes_company_read`,
    );
    await q.query(
      `ALTER POLICY tenant_isolation ON public.organization_people RENAME TO organization_people_company_read`,
    );
    await q.query(captureRowChange('CREATE OR REPLACE', 'audit.row_changes'));
    await q.query(
      captureTenantErasure('CREATE OR REPLACE', 'audit.row_changes'),
    );
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        GRANT USAGE ON SCHEMA audit TO virtex_app;
      END IF;
    END $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        REVOKE USAGE ON SCHEMA audit FROM virtex_app;
      END IF;
    END $$`);
    await q.query(
      `ALTER POLICY organization_people_company_read ON public.organization_people RENAME TO tenant_isolation`,
    );
    await q.query(
      `ALTER POLICY row_changes_company_read ON audit.row_changes RENAME TO tenant_isolation`,
    );
    for (const [from, to] of INDEXES)
      await q.query(`ALTER INDEX audit."${to}" RENAME TO "${from}"`);
    for (const [from, to] of CONSTRAINTS)
      await q.query(
        `ALTER TABLE audit.row_changes RENAME CONSTRAINT "${to}" TO "${from}"`,
      );
    await q.query(
      `ALTER SEQUENCE audit.row_changes_id_seq RENAME TO audit_row_changes_id_seq`,
    );
    await q.query(`ALTER TABLE audit.row_changes RENAME TO audit_row_changes`);
    await q.query(`ALTER TABLE audit.audit_row_changes SET SCHEMA public`);
    await q.query(
      captureRowChange('CREATE OR REPLACE', 'public.audit_row_changes'),
    );
    await q.query(
      captureTenantErasure('CREATE OR REPLACE', 'public.audit_row_changes'),
    );
  }
}

/** The key and the check; renaming the key renames the index behind it. */
const CONSTRAINTS: ReadonlyArray<readonly [string, string]> = [
  ['PK_audit_row_changes', 'PK_row_changes'],
  ['CHK_audit_row_changes_operation', 'CHK_row_changes_operation'],
];

const INDEXES: ReadonlyArray<readonly [string, string]> = [
  ['IDX_audit_row_changes_record', 'IDX_row_changes_record'],
  ['IDX_audit_row_changes_occurred_at', 'IDX_row_changes_occurred_at'],
  ['IDX_audit_row_changes_erasures', 'IDX_row_changes_erasures'],
];
