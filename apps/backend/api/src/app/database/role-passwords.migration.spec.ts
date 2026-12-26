import * as fs from 'node:fs';
import * as path from 'node:path';
import { MigrationInterface } from 'typeorm';
import { describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { TenantRowLevelSecurity1789002100000 } from './migrations/1789002100000-TenantRowLevelSecurity';
import { AiPlatform1789030000000 } from './migrations/1789030000000-AiPlatform';

/**
 * A migration builds one database; a role belongs to the whole server (F-22).
 *
 * TenantRowLevelSecurity and AiPlatform gave `virtex_app` and `virtex_ai_engine` the password of the
 * environment every time they ran. Every database migrated on a server rewrote the role's row in
 * `pg_authid`, which all of them share: two migrated at once collided ("tuple concurrently updated",
 * as two migration probes did in one run of the suite). A database migrated with another
 * environment's variables changed the password the others' services enter with. And the password
 * travelled in the statement's text, where the server's log records it.
 *
 * The migrations create the roles; `npm run db:role-passwords` gives them their passwords, after the
 * migrations, in every deploy (`npm run db:deploy`).
 */
describe('Role passwords in the migrations', () => {
  const directory = path.join(__dirname, 'migrations');
  const sources = [directory, path.join(directory, 'support')].flatMap((dir) =>
    fs
      .readdirSync(dir)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => path.join(dir, file)),
  );

  it('no migration gives a role a password', () => {
    const giving = sources.filter((file) => /\b(?:ALTER|CREATE)\s+(?:ROLE|USER)\b[^;`]*\bPASSWORD\b/i.test(fs.readFileSync(file, 'utf8')));
    expect(sources.length).toBeGreaterThan(100);
    expect(giving.map((file) => path.basename(file))).toEqual([]);
  });
});

// AUDIT-005: administrator by design — migrates databases of its own and holds a role's row, as the schema owner does on deploy.
describeWithDb('Role passwords are not written by a database’s migration', () => {
  jest.setTimeout(120_000);

  const cases: Array<[string, MigrationInterface, string, string]> = [
    ['tenant_rls_roles', new TenantRowLevelSecurity1789002100000(), 'virtex_app', 'APP_DB_PASSWORD'],
    ['ai_platform_roles', new AiPlatform1789030000000(), 'virtex_ai_engine', 'AI_ENGINE_DB_PASSWORD'],
  ];

  for (const [label, migration, role, variable] of cases) {
    describe(migration.constructor.name, () => {
      let probe: MigrationProbe;

      beforeAll(async () => {
        probe = await openMigrationProbe(label, migration);
      });

      afterAll(async () => {
        await probe?.drop();
      });

      it(`runs to the end while another transaction holds ${role}`, async () => {
        // With the variable set the old migration wrote the role; without it, it did not, and this
        // would pass for the wrong reason.
        expect(process.env[variable]).toBeTruthy();
        const [existing] = await probe.dataSource.query(`SELECT rolconnlimit FROM pg_roles WHERE rolname = $1`, [role]);
        expect(existing).toBeDefined();

        // Another database's migration in the middle of writing the role: its row stays locked until
        // that transaction ends. This one changes nothing, and is rolled back.
        const holder = probe.dataSource.createQueryRunner();
        const q = probe.dataSource.createQueryRunner();
        try {
          await holder.startTransaction();
          await holder.query(`ALTER ROLE ${role} CONNECTION LIMIT ${Number(existing.rolconnlimit)}`);

          await q.startTransaction();
          // A wait for the role's row ends here, as an error, instead of in the suite's timeout.
          await q.query(`SET LOCAL lock_timeout = '5s'`);
          try {
            await migration.up(q);
            await q.commitTransaction();
          } catch (error) {
            await q.rollbackTransaction();
            throw error;
          }
        } finally {
          if (holder.isTransactionActive) await holder.rollbackTransaction();
          await holder.release();
          await q.release();
        }

        const [after] = await probe.dataSource.query(`SELECT rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname = $1`, [role]);
        expect(after).toEqual({ rolcanlogin: true, rolbypassrls: false });
      });
    });
  }
});
