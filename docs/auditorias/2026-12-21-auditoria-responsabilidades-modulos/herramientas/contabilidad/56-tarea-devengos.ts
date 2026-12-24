/** Ejecuta, solo para Conta33P, el mismo método que la tarea programada `auto-reversals` corre el día 1. */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import * as fs from 'fs';
import { bootApplication } from '../../../../../tools/verify/support/qa-company-session';
import { AutoReversalService } from '../../../../../apps/backend/api/src/app/journal-entries/auto-reversal.service';
import { runAsTenantJob } from '../../../../../apps/backend/api/src/app/shared/tenancy/tenant-job';
(async () => {
  const C = join(
    process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33'),
    'contabilidad/datos',
  );
  const org = JSON.parse(fs.readFileSync(`${C}/empresas.json`, 'utf8')).Conta33P
    .organizationId;
  const d = JSON.parse(fs.readFileSync(`${C}/devengo.json`, 'utf8'));
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const servicio = app.get(AutoReversalService, {
    strict: false,
  }) as unknown as { reverseAccrualsFor(o: string, f: Date): Promise<void> };
  await runAsTenantJob(ds, org, () =>
    servicio.reverseAccrualsFor(org, new Date('2026-12-01T00:00:00Z')),
  );
  const q = ds.createQueryRunner();
  await q.query(`SELECT set_config('app.current_organization', $1, false)`, [
    org,
  ]);
  console.log(
    'asiento:',
    JSON.stringify(
      (
        await q.query(
          'SELECT entry_number, status, is_reversed, reverses_next_period FROM journal_entries WHERE id = $1',
          [d.id],
        )
      )[0],
    ),
  );
  console.log(
    'auditoría:',
    JSON.stringify(
      (
        await q
          .query(
            `SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY 1 DESC LIMIT 3`,
            [d.id],
          )
          .catch((e: Error) => [String(e.message)])
      )
        .map(
          (r: Record<string, unknown>) =>
            r['new_value'] ?? r['newValue'] ?? r['new_values'] ?? r,
        )
        .slice(0, 3),
    ).slice(0, 900),
  );
  await q.release();
  await app.close();
  process.exit(0);
})().catch((e) => {
  console.error('FALLA', e);
  process.exit(1);
});
