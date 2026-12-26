import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The trigger's record of a change names the API key it came with (R-16, AUDIT-010).
 *
 * ## What was missing
 *
 * A program acting for a person sends an API key; `audit_logs` names that key on every change the
 * request made (`api_key_id`, R-16), so a company can tell what its integrator did from what its
 * people did. The row-change audit (`RowChangeAudit1790200300000`) was written before R-16 and
 * recorded the person alone: the same change, looked up in both trails, said «Ana» in one and
 * «Ana, through the key of the ERP connector» in the other. The triggers are meant to replace the
 * subscriber that writes `audit_logs`, and cannot while they know less than it does.
 *
 * ## How it is captured
 *
 * The unit of work stamps the key as a fifth claim, `app.current_api_key_id`, as it stamps the
 * person (`tenant-connection.ts`); a connection that carries none has it empty. The column takes
 * it as its DEFAULT, through the same `audit.claimed_uuid` the person and the impersonator are
 * read with — what is not a uuid is no claim. It is the shape the table already gives the other
 * facts of the session (`session_role DEFAULT session_user`, `transaction_id DEFAULT
 * pg_current_xact_id()`): the default is evaluated by the INSERT the capture makes, in the session
 * that made the change, so every row the triggers write names the key without either capture
 * function being rewritten. Only `virtex_audit_capture` inserts into the table (its policy), and
 * neither function names the column, so nothing writes a key the session did not carry.
 *
 * ## Deployment and recovery
 *
 * Two catalogue-only statements under a brief ACCESS EXCLUSIVE lock, no table rewrite: the column
 * is added without a default, so the rows already recorded read NULL (the key was not recorded
 * then), and the default is set after, which applies only to rows inserted from then on. `down`
 * drops the column; the rows written meanwhile lose only the key, and the capture keeps working
 * (neither function names the column).
 */
export class RowChangeAuditApiKey1790200800000 implements MigrationInterface {
  name = 'RowChangeAuditApiKey1790200800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Added bare, then given its default: a default in the ADD would be evaluated once, in this
    // session, and kept for every existing row; set afterwards it applies to new rows only.
    await queryRunner.query(`ALTER TABLE public.audit_row_changes ADD COLUMN api_key_id uuid NULL`);
    await queryRunner.query(
      `ALTER TABLE public.audit_row_changes ALTER COLUMN api_key_id SET DEFAULT audit.claimed_uuid('app.current_api_key_id')`,
    );
    await queryRunner.query(`
      COMMENT ON COLUMN public.audit_row_changes.api_key_id IS
        'The API key the change came with (claim app.current_api_key_id), as audit_logs.api_key_id names it (R-16). NULL when none.'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE public.audit_row_changes DROP COLUMN IF EXISTS api_key_id`);
  }
}
