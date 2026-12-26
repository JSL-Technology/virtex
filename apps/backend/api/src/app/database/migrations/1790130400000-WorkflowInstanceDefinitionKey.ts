import { createHash } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An instance's definition is a foreign key, not a promise.
 *
 * Deleting a definition counted its instances first and refused when there were any; two requests
 * racing could still delete one an instance had just started on, and the instance's detail then
 * swallowed the missing definition as `null`. The database now refuses the delete, so the detail
 * can rely on it. An orphan already there is reported by id rather than deleted with its history.
 */
export class WorkflowInstanceDefinitionKey1790130400000 implements MigrationInterface {
  name = 'WorkflowInstanceDefinitionKey1790130400000';

  public async up(q: QueryRunner): Promise<void> {
    const orphans: Array<{ id: string }> = await q.query(
      `SELECT i."id" FROM "workflow_instances" i
        WHERE NOT EXISTS (SELECT 1 FROM "workflow_definitions" d WHERE d."id" = i."definition_id")`,
    );
    if (orphans.length > 0) {
      throw new Error(
        `workflow_instances without their definition: ${orphans.map((row) => row.id).join(', ')}. Restore or archive them before migrating.`,
      );
    }
    await q.query(
      `ALTER TABLE "workflow_instances" ADD CONSTRAINT "FK_workflow_instances_definition"
         FOREIGN KEY ("definition_id") REFERENCES "workflow_definitions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    // Both tables carry a tenant: the key may not point at another company's definition.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS "tg_same_tenant_${md5Prefix('FK_workflow_instances_definition')}" ON "workflow_instances"`);
    await q.query(`ALTER TABLE "workflow_instances" DROP CONSTRAINT IF EXISTS "FK_workflow_instances_definition"`);
  }
}

/** The guard trigger's name, as `virtex_install_same_tenant_guards()` derives it. */
function md5Prefix(constraint: string): string {
  return createHash('md5').update(constraint).digest('hex').slice(0, 24);
}
