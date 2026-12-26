import 'reflect-metadata';
import { NestFactory, Reflector } from '@nestjs/core';
import { DataSource, Like, Repository } from 'typeorm';
import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { Customer } from '../../apps/backend/api/src/app/customers/entities/customer.entity';
import { OrganizationDomain } from '../../apps/backend/api/src/app/organizations/entities/organization-domain.entity';
import { IdentityProvider } from '../../apps/backend/api/src/app/auth/entities/identity-provider.entity';
import { EnterpriseSsoService } from '../../apps/backend/api/src/app/auth/services/enterprise-sso.service';
import { SecretEncryptionService } from '../../apps/backend/api/src/app/auth/services/secret-encryption.service';
import { AuditTrailService } from '../../apps/backend/api/src/app/audit/audit.service';
import { ActionType } from '../../apps/backend/api/src/app/audit/entities/audit-log.entity';
import { runInTenantContext } from '../../apps/backend/api/src/app/shared/tenancy/tenant-context';
import { actAsTenantWithin } from '../../apps/backend/api/src/app/shared/tenancy/tenant-job';
import { TenantUnitOfWork, tenantRepositoryToken } from '../../apps/backend/api/src/app/shared/tenancy/tenant-unit-of-work';
import { TenantConnectionInterceptor } from '../../apps/backend/api/src/app/shared/tenancy/tenant-connection.interceptor';
import { openTenantConnection, returnTenantConnection } from '../../apps/backend/api/src/app/shared/tenancy/tenant-connection';
import { NotificationsService } from '../../apps/backend/api/src/app/notifications/notifications.service';
import { PushNotificationsController } from '../../apps/backend/api/src/app/push-notifications/push-notifications.controller';
import { UsersService } from '../../apps/backend/api/src/app/users/users.service';
import { OrganizationInvitationsService } from '../../apps/backend/api/src/app/users/invitations/organization-invitations.service';
import { recordSignupConsent } from '../../apps/backend/api/src/app/control-plane/onboarding/signup-consent';
import { RolesService } from '../../apps/backend/api/src/app/roles/roles.service';
import { WebAuthnService } from '../../apps/backend/api/src/app/auth/services/webauthn.service';
import { MfaOrchestratorService } from '../../apps/backend/api/src/app/auth/services/mfa-orchestrator.service';
import { VerificationCodeStore } from '../../apps/backend/api/src/app/auth/services/verification-code-store';
import { VerificationType } from '../../apps/backend/api/src/app/auth/entities/verification-code.entity';
import * as argon2 from 'argon2';
import { TokenService } from '../../apps/backend/api/src/app/auth/services/token.service';
import { SessionService } from '../../apps/backend/api/src/app/auth/services/session.service';
import { SessionRevocationService } from '../../apps/backend/api/src/app/auth/services/session-revocation.service';
import { McpOAuthService } from '../../apps/backend/api/src/app/ai/mcp/mcp-oauth.service';
import { CredentialStore } from '../../apps/backend/api/src/app/users/persistence/credential-store';
import { SecurityAnalysisService } from '../../apps/backend/api/src/app/auth/services/security-analysis.service';
import { LegalService } from '../../apps/backend/api/src/app/legal/legal.service';
import { PendingRegistrationStore } from '../../apps/backend/api/src/app/control-plane/onboarding/persistence/pending-registration-store';
import { PendingRegistrationCleanupService } from '../../apps/backend/api/src/app/control-plane/onboarding/pending-registration-cleanup.service';
import { createHash } from 'node:crypto';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, from, switchMap } from 'rxjs';

/**
 * Proves that tenant isolation holds THROUGH the application, not just in the database.
 *
 * `verify:rls` shows the policies isolate correctly when psql sets the variable by hand. That is a
 * statement about PostgreSQL. This is the statement that matters: that a service using the
 * repository the application injects (`@InjectTenantRepository`) or its `TenantUnitOfWork`, issuing a
 * query with NO tenant filter of its own, still sees only its own tenant — because the request was
 * pinned to a connection carrying the setting (ADR-0041). And that TypeORM's own `DataSource`, which
 * nothing patches any more, sees nothing inside a request: there is no implicit routing left to
 * rely on, and none to leak through.
 *
 * Run it against a disposable database, with DB_USERNAME pointing at `virtex_app`:
 *
 *   DB_USERNAME=virtex_app npm run verify:rls-runtime
 *
 * Connecting as the table owner makes every check pass for the wrong reason — the owner bypasses
 * the policies — so the script refuses to run as owner rather than report a false success.
 */
const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** Sembradas por `verify:rls`, que corre antes como administrador. */
const PERSON_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const PERSON_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const ROLE_OF_B = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';
const ROLE_OF_A = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(
    `  ${ok ? '✓' : '✗'} ${name}` +
      (ok ? '' : `\n      esperado ${JSON.stringify(expected)}, obtenido ${JSON.stringify(actual)}`),
  );
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const dataSource = app.get(DataSource);
  const repo = app.get<Repository<Customer>>(tenantRepositoryToken(Customer));
  const uow = app.get(TenantUnitOfWork);

  const role: Array<{ current_user: string }> = await dataSource.query(`SELECT current_user`);
  console.log(`\n  Conectado como: ${role[0].current_user}`);
  if (role[0].current_user !== 'virtex_app') {
    console.error(
      '\n✗ Este script debe correr como virtex_app. Como dueño de las tablas las políticas no ' +
        'aplican y todas las comprobaciones pasarían por el motivo equivocado.\n',
    );
    await app.close();
    process.exit(1);
  }

  /**
   * What the interceptor does, without an HTTP request to hang it on.
   *
   * Ser una COPIA de lo que hace el interceptor es la limitación de este ayudante, y hay que
   * nombrarla: durante meses estas comprobaciones pasaron mientras las 17 rutas con
   * `@Idempotent()` no veían ni una fila, porque el fallo estaba en el interceptor de verdad y
   * no en esta copia. La comprobación 6 usa el interceptor real por eso.
   */
  async function asTenant<T>(organizationId: string, fn: () => Promise<T>): Promise<T> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`SELECT set_config('app.current_organization', $1, false)`, [organizationId]);
    try {
      return await runInTenantContext(
        { organizationId, manager: dataSource.createEntityManager(runner) },
        fn,
      );
    } finally {
      await runner.query(`RESET app.current_organization`);
      await runner.release();
    }
  }

  // Arrange as each tenant, which also proves writes land under the right policy.
  for (const [org, tag] of [[ORG_A, 'A'], [ORG_B, 'B']] as const) {
    await asTenant(org, async () => {
      await repo.delete({ organizationId: org });
      await repo.save(
        repo.create({
          organizationId: org,
          email: `runtime-${tag}@example.com`,
          companyName: `Cliente de ${tag}`,
        } as Partial<Customer>),
      );
    });
  }

  // 1. The query carries NO tenant filter. Anything it returns, the database decided to show.
  for (const [org, tag] of [[ORG_A, 'A'], [ORG_B, 'B']] as const) {
    const names = await asTenant(org, async () => (await repo.find()).map((c) => c.companyName));
    check(`repositorio sin filtro: la empresa ${tag} ve solo lo suyo`, names.sort(), [
      `Cliente de ${tag}`,
    ]);
  }

  // 2. Asking explicitly for the other tenant's rows returns nothing, rather than returning them.
  const stolen = await asTenant(ORG_A, async () =>
    repo.find({ where: { organizationId: ORG_B } }),
  );
  check('pedir explícitamente las filas de otra empresa devuelve cero', stolen.length, 0);

  // 3. A query builder — the path most services use for anything non-trivial — obeys too.
  const viaBuilder = await asTenant(ORG_B, async () =>
    repo.createQueryBuilder('c').select('c.companyName', 'name').getRawMany(),
  );
  check('el query builder también obedece', viaBuilder.map((r) => r.name), ['Cliente de B']);

  // 4. The unit of work's transaction must run on the pinned connection, not a fresh one.
  const inTransaction = await asTenant(ORG_A, async () =>
    uow.transaction(async (manager) =>
      (await manager.find(Customer)).map((c) => c.companyName),
    ),
  );
  check('TenantUnitOfWork.transaction usa la conexión de la petición', inTransaction, ['Cliente de A']);

  // 5. Outside any tenant context the policies deny, so a leak cannot hide in a background job that
  //    forgot to establish one: it returns nothing and is noticed, rather than returning everything.
  const outside = await repo.find();
  check('fuera de contexto de empresa no se ve nada', outside.length, 0);

  // 6. El interceptor DE VERDAD, con un interceptor de dentro que aplaza `next.handle()`.
  //
  //    Esta es la forma de `IdempotencyInterceptor`: reclama la clave con una promesa y solo
  //    después llama al manejador. El manejador corre entonces en un microtask posterior, y el
  //    interceptor tiene que haber abierto el contexto alrededor de la SUSCRIPCIÓN para que el
  //    inquilino siga puesto ahí. Cuando no lo hacía, esta consulta devolvía cero filas: la
  //    transacción del servicio cogía una conexión limpia del pool y las políticas no veían nada.
  //
  //    Las comprobaciones 1-5 no lo detectaban porque `asTenant` es una copia del interceptor, no
  //    el interceptor. Esta corre el real.
  // A handler and a class with no metadata: the route is an ordinary one, not ShortLivedConnections.
  class RutaDePrueba {
    manejar(): void {
      // Never called: the interceptor reads only the handler's metadata, and this one has none.
    }
  }
  const contextoHttp = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ user: { organizationId: ORG_A } }) }),
    getHandler: () => RutaDePrueba.prototype.manejar,
    getClass: () => RutaDePrueba,
  } as unknown as ExecutionContext;

  const manejadorAplazado: CallHandler = {
    handle: () =>
      from(Promise.resolve('clave-reclamada')).pipe(
        // Una consulta real, dentro de una transacción real, como la haría un servicio.
        switchMap(() =>
          from(
            uow.transaction(async (manager) =>
              (await manager.find(Customer)).map((c) => c.companyName),
            ),
          ),
        ),
      ),
  };

  const trasAplazar = await firstValueFrom(
    new TenantConnectionInterceptor(dataSource, new Reflector()).intercept(contextoHttp, manejadorAplazado),
  );
  check('el interceptor real sostiene el inquilino tras un `await` de otro interceptor', trasAplazar, [
    'Cliente de A',
  ]);

  // 8-9. The paths that do NOT go through a repository: the unit of work's manager and raw SQL.
  const viaManager = await asTenant(ORG_A, async () =>
    (await uow.manager.find(Customer)).map((c) => c.companyName),
  );
  check('TenantUnitOfWork.manager dentro de una empresa ve sus filas', viaManager, ['Cliente de A']);

  const viaQuery = await asTenant(ORG_B, async () =>
    (await uow.query(`SELECT "companyName" AS name FROM customers`)).map((r: { name: string }) => r.name),
  );
  check('TenantUnitOfWork.query dentro de una empresa ve sus filas', viaQuery, ['Cliente de B']);

  // 10. TypeORM as published routes nothing: inside a request, its own manager, query and runner take
  //     a clean connection, and row-level security shows them nothing — not another tenant's rows.
  //     `verify:data-access` keeps application code from reaching them.
  const rawInRequest = await asTenant(ORG_A, async () => {
    const runner = dataSource.createQueryRunner();
    try {
      return {
        manager: (await dataSource.manager.find(Customer)).length,
        query: (await dataSource.query(`SELECT 1 FROM customers`)).length,
        runner: (await runner.manager.find(Customer)).length,
      };
    } finally {
      await runner.release();
    }
  });
  check('el DataSource sin parchear no ve filas de empresa dentro de una petición', rawInRequest, { manager: 0, query: 0, runner: 0 });

  // The connection goes back to the pool clean: the next borrower is not inherited into a tenant.
  const afterRelease = await dataSource.query(`SELECT current_setting('app.current_organization', true) AS org`);
  check('la conexión vuelve al pool sin empresa', afterRelease[0].org || null, null);

  // 11. A scheduled job acting for every tenant sees each one's rows, one at a time.
  const perTenant: string[] = [];
  await uow.forEachTenant(async () => {
    perTenant.push(...(await repo.find()).map((c) => c.companyName));
  }, [ORG_A, ORG_B]);
  check('un trabajo por empresa ve las filas de cada una', perTenant.sort(), ['Cliente de A', 'Cliente de B']);

  // 7. Enterprise SSO before sign-in. Discovery runs with NO tenant: it must find the IdP of the
  //    organization that VERIFIED the domain (through the read-only `sso_routing` policy), load
  //    that IdP under its own tenant, and see nothing else — not another tenant's pending claim,
  //    not an IdP outside its context. Before, it saw nothing at all, so for this role enterprise
  //    SSO could never be discovered.
  const domains = app.get<Repository<OrganizationDomain>>(tenantRepositoryToken(OrganizationDomain));
  const idps = app.get<Repository<IdentityProvider>>(tenantRepositoryToken(IdentityProvider));
  const sso = app.get(EnterpriseSsoService);
  const ssoDomain = `rls-runtime-${Date.now()}.example`;
  // What an earlier run left if it stopped before its clean-up (a check that threw): a second IdP
  // of A would make the discovery below answer with that one instead.
  for (const org of [ORG_A, ORG_B]) {
    await asTenant(org, async () => {
      await idps.delete({ organizationId: org, name: 'IdP de A' });
      await domains.delete({ organizationId: org, domain: Like('rls-runtime-%.example') });
    });
  }

  const idpOfA = await asTenant(ORG_A, async () => {
    await domains.save(
      domains.create({
        organizationId: ORG_A, domain: ssoDomain, verified: true, verifiedAt: new Date(),
        verificationToken: 'runtime-a',
      }),
    );
    return idps.save(
      idps.create({
        organizationId: ORG_A, name: 'IdP de A', issuerUrl: 'https://idp.example', clientId: 'a',
        clientSecretEncrypted: app.get(SecretEncryptionService).encrypt('client-secret-a'), enabled: true,
      } as Partial<IdentityProvider>),
    );
  });
  await asTenant(ORG_B, async () => {
    await domains.save(
      domains.create({ organizationId: ORG_B, domain: ssoDomain, verified: false, verificationToken: 'runtime-b' }),
    );
  });

  const discovered = await sso.discoverByEmail(`persona@${ssoDomain}`);
  check('SSO: el descubrimiento sin inquilino encuentra el IdP de quien verificó el dominio', discovered?.idpId, idpOfA.id);
  const loaded = await sso.getEnabledIdpOrThrow(idpOfA.id, ORG_A).then((i) => i.id, () => null);
  check('SSO: el IdP se carga en el contexto de su empresa', loaded, idpOfA.id);
  const wrongOrg = await sso.getEnabledIdpOrThrow(idpOfA.id, ORG_B).then(() => 'visible', () => 'no');
  check('SSO: con otra empresa, el IdP no se encuentra', wrongOrg, 'no');
  const pendingOutside = await domains.count({ where: { domain: ssoDomain, verified: false } });
  check('SSO: una reclamación pendiente no se ve fuera de su empresa', pendingOutside, 0);
  const idpOutside = await idps.count({ where: { id: idpOfA.id } });
  check('SSO: un IdP no se ve fuera de contexto de empresa', idpOutside, 0);

  // 12. Una operación intercompañía es de sus DOS partes (AUDIT-008): la registra el emisor y la
  // ve el receptor; no la registra el receptor en nombre del emisor, y sin empresa no se ve. Dentro
  // de una transacción que se revierte: la aplicación no puede borrar una operación, a propósito.
  const ROLLBACK = new Error('rollback');
  let intercompany: { n: number; forged: string } | undefined;
  await asTenant(ORG_A, () =>
    uow
      .transaction(async (manager) => {
        const [{ id }] = await manager.query(
          `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, currency_code, description)
           VALUES ($1, $2, 1, 'DOP', 'verify:rls-runtime') RETURNING id`,
          [ORG_A, ORG_B],
        );
        intercompany = await actAsTenantWithin(manager, ORG_B, async () => {
          const [{ n }] = await manager.query(`SELECT count(*)::int AS n FROM intercompany_transactions WHERE id = $1`, [id]);
          // In a SAVEPOINT: the refusal aborts only the attempt, not the transaction around it.
          const forged = await manager
            .transaction((attempt) =>
              attempt.query(
                `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, currency_code, description)
                 VALUES ($1, $2, 1, 'DOP', 'forjada') RETURNING id`,
                [ORG_A, ORG_B],
              ),
            )
            .then(() => 'aceptada', (error: Error) => (/row-level security/.test(error.message) ? 'rechazada' : error.message));
          return { n, forged };
        });
        throw ROLLBACK;
      })
      .catch((error: unknown) => {
        if (error !== ROLLBACK) throw error;
      }),
  );
  check('intercompañía: la receptora ve la operación que registró la emisora', intercompany?.n, 1);
  check('intercompañía: la receptora no registra operaciones en nombre de la emisora', intercompany?.forged, 'rechazada');

  // 13. El rastro de auditoría (AUDIT-008): la empresa ve el suyo y no el de otra; un evento sin
  // empresa solo entra por `audit_append_without_company`. Escrito por el servicio de la aplicación,
  // sin nombrar la empresa: la toma de la unidad de trabajo. El rastro es de solo anexar, así que
  // las filas se quedan, con una entidad que dice qué son.
  const audit = app.get(AuditTrailService);
  const marker = `verify-rls-runtime-${Date.now()}`;
  const countMarker = async () =>
    ((await uow.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1`, [marker])) as Array<{ n: number }>)[0].n;
  await asTenant(ORG_A, () => audit.record(null, 'verify_rls_runtime', marker, ActionType.READ, { probe: true }));
  check('auditoría: la empresa ve su propio rastro', await asTenant(ORG_A, countMarker), 1);
  check('auditoría: otra empresa no ve ese rastro', await asTenant(ORG_B, countMarker), 0);
  check('auditoría: sin empresa no se ve ningún rastro', await countMarker(), 0);
  const appendedDirectly = await uow
    .query(`INSERT INTO audit_logs (entity, entity_id, "actionType") VALUES ('verify_rls_runtime', $1, 'READ')`, [marker])
    .then(() => 'aceptada', (error: Error) => (/row-level security/.test(error.message) ? 'rechazada' : error.message));
  check('auditoría: un evento sin empresa no entra sin la función acotada', appendedDirectly, 'rechazada');

  // 14. La auditoría por filas (AUDIT-010, ADR-0044): un UPDATE con SQL escrito a mano dentro de la
  // unidad de trabajo de una empresa, que ningún evento de TypeORM ve, deja su fila en el rastro de
  // esa empresa; otra empresa no la ve, y la aplicación no puede escribir en ese rastro.
  const [probe] = (await asTenant(ORG_A, () =>
    uow.query(`SELECT id FROM customers WHERE organization_id = $1 LIMIT 1`, [ORG_A]),
  )) as Array<{ id: string }>;
  await asTenant(ORG_A, () => uow.query(`UPDATE customers SET industry = $2 WHERE id = $1`, [probe.id, marker]));
  const capturedChange = async () =>
    (
      (await uow.query(
        `SELECT count(*)::int AS n FROM audit.row_changes
          WHERE table_name = 'customers' AND entity_id = $1 AND operation = 'UPDATE' AND new_values ->> 'industry' = $2`,
        [probe.id, marker],
      )) as Array<{ n: number }>
    )[0].n;
  check('auditoría por filas: un UPDATE con SQL a mano deja su fila en el rastro de la empresa', await asTenant(ORG_A, capturedChange), 1);
  check('auditoría por filas: otra empresa no ve esa fila', await asTenant(ORG_B, capturedChange), 0);
  const forgedChange = await asTenant(ORG_A, () =>
    uow
      .query(
        `INSERT INTO audit.row_changes (origin, database_role, table_name, entity_id, row_key, operation)
         VALUES ('forjada', 'virtex_app', 'customers', $1, '{}', 'UPDATE')`,
        [probe.id],
      )
      .then(
        () => 'aceptada',
        (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazada' : error.message),
      ),
  );
  check('auditoría por filas: la aplicación no escribe en el rastro', forgedChange, 'rechazada');

  // 15. Los avisos (AUDIT-008): son de su destinatario. Un trabajo de la empresa los escribe sin
  // poder leerlos de vuelta; solo el destinatario, en una petición de esa empresa, los ve; otra
  // empresa ni los ve ni escribe en su nombre; y darlos por resueltos llega solo a los de la empresa.
  // La petición se abre con `openTenantConnection`, la misma función que usa el interceptor.
  async function asRequest<T>(organizationId: string, userId: string, fn: () => Promise<T>): Promise<T> {
    const { runner, store } = await openTenantConnection(dataSource, organizationId, {
      kind: 'request',
      actor: { userId, ipAddress: null },
      origin: 'verify:rls-runtime',
    });
    try {
      return await runInTenantContext(store, fn);
    } finally {
      await returnTenantConnection(runner, { organizationId, graceMs: 0 });
    }
  }
  const notices = app.get(NotificationsService);
  const noticeLink = `/verify-rls-runtime/${Date.now()}`;
  const sentNotice = await asTenant(ORG_A, () =>
    notices
      .createLocalizedNotification(PERSON_A, 'es', {
        titleKey: 'notifications.overdue_invoices.title',
        bodyKey: 'notifications.overdue_invoices.body',
        link: noticeLink,
        organizationId: ORG_A,
      })
      .then(
        (notice) => notice.id,
        (error: Error) => `rechazado: ${error.message}`,
      ),
  );
  const countNotice = async () =>
    ((await uow.query(`SELECT count(*)::int AS n FROM notification WHERE id::text = $1`, [sentNotice])) as Array<{ n: number }>)[0].n;
  check('avisos: un trabajo de la empresa envía un aviso a uno de los suyos', /^[0-9a-f-]{36}$/.test(sentNotice), true);
  check('avisos: el trabajo que lo envía no lo lee de vuelta', await asTenant(ORG_A, countNotice), 0);
  check(
    'avisos: su destinatario lo ve en una petición de esa empresa',
    (await asRequest(ORG_A, PERSON_A, () => notices.getNotifications(PERSON_A, 'es', ORG_A))).some((n) => n.id === sentNotice),
    true,
  );
  check('avisos: otra persona de la empresa no lo ve', await asRequest(ORG_A, PERSON_B, countNotice), 0);
  check('avisos: su destinatario no lo ve desde otra empresa', await asRequest(ORG_B, PERSON_A, countNotice), 0);
  const forgedNotice = await asTenant(ORG_B, () =>
    uow
      .query(`INSERT INTO notification (title, body, "userId", organization_id) VALUES ('x', 'y', $1, $2)`, [PERSON_A, ORG_A])
      .then(
        () => 'aceptado',
        (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazado' : error.message),
      ),
  );
  check('avisos: otra empresa no escribe avisos en nombre de esta', forgedNotice, 'rechazado');
  check('avisos: otra empresa no da por resueltos los de esta', await asTenant(ORG_B, () => notices.markReadByLink(ORG_B, noticeLink)), 0);
  check('avisos: la empresa da por resueltos los suyos', await asTenant(ORG_A, () => notices.markReadByLink(ORG_A, noticeLink)), 1);

  // 16. Las suscripciones push (AUDIT-008): son de su persona. Se registran por el controlador real,
  // en una petición; un trabajo de la empresa no las lee, y solo alcanza los navegadores de sus
  // miembros a través de `push_endpoints_of`. `PERSON_A` es miembro de A y no de B.
  const push = app.get(PushNotificationsController);
  const browser = `https://fcm.googleapis.com/fcm/send/verify-rls-runtime-${Date.now()}`;
  const browserKeys = {
    p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  };
  await asRequest(ORG_A, PERSON_A, () => push.subscribe({ endpoint: browser, keys: browserKeys } as never));
  const countBrowser = async () =>
    ((await uow.query(`SELECT count(*)::int AS n FROM push_subscription WHERE endpoint = $1`, [browser])) as Array<{ n: number }>)[0].n;
  const reachableFrom = (organizationId: string) =>
    asTenant(organizationId, async () =>
      ((await uow.query(`SELECT endpoint FROM public.push_endpoints_of($1)`, [PERSON_A])) as Array<{ endpoint: string }>).some(
        (row) => row.endpoint === browser,
      ),
    );
  check('push: la persona ve la suscripción que registró', await asRequest(ORG_A, PERSON_A, countBrowser), 1);
  check('push: otra persona de otra empresa no la ve', await asRequest(ORG_B, PERSON_B, countBrowser), 0);
  check('push: un trabajo de la empresa no la lee', await asTenant(ORG_A, countBrowser), 0);
  check('push: la empresa de la persona alcanza su navegador', await reachableFrom(ORG_A), true);
  check('push: otra empresa no lo alcanza', await reachableFrom(ORG_B), false);
  await asRequest(ORG_A, PERSON_A, () => push.unsubscribe({ endpoint: browser } as never, { id: PERSON_A } as never));
  check('push: la persona retira su suscripción', await asRequest(ORG_A, PERSON_A, countBrowser), 0);

  // 17. Las pertenencias (AUDIT-008): el cargador real de la autenticación, llamado fuera de toda
  // unidad de trabajo como lo llama el guard del JWT, lista las empresas de la persona porque las
  // lee en la unidad de trabajo de ella; una empresa ve a sus miembros y no los de otra, no concede
  // pertenencias en otra, y `membership_leave` no dice nada de quien no es su miembro.
  const users = app.get(UsersService);
  const forAuth = await users.findUserByIdForAuth(PERSON_A);
  check('pertenencias: la autenticación lista las empresas de la persona', (forAuth?.organizations ?? []).map((o) => o.id), [ORG_A]);
  const membersOf = (organizationId: string) =>
    asTenant(ORG_A, async () =>
      ((await uow.query(`SELECT count(*)::int AS n FROM user_organizations WHERE organization_id = $1`, [organizationId])) as Array<{ n: number }>)[0].n,
    );
  check('pertenencias: la empresa ve a sus miembros', (await membersOf(ORG_A)) > 0, true);
  check('pertenencias: la empresa no ve los de otra', await membersOf(ORG_B), 0);
  const grantedElsewhere = await asTenant(ORG_A, () =>
    uow
      .query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [PERSON_A, ORG_B])
      .then(
        () => 'aceptada',
        (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazada' : error.message),
      ),
  );
  check('pertenencias: una empresa no concede pertenencias en otra', grantedElsewhere, 'rechazada');
  check(
    'pertenencias: retirar a quien no es miembro no cambia nada ni dice nada',
    await asTenant(ORG_A, () => uow.query(`SELECT public.membership_leave($1) AS outcome`, [PERSON_B]).then((rows: Array<{ outcome: string }>) => rows[0].outcome)),
    'not_member',
  );

  // 18. Las invitaciones (AUDIT-008): B invita a `PERSON_A`, que la ve con el servicio real desde
  // A, la empresa en la que actúa; A no la ve, otra persona tampoco, y el rechazo del destinatario
  // llega a B sin que nadie más pueda reescribirla.
  const invitationsService = app.get(OrganizationInvitationsService);
  const [{ id: invitationId }] = (await asTenant(ORG_B, () =>
    uow.query(
      `INSERT INTO organization_invitations (organization_id, user_id, role_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 day') RETURNING id`,
      [ORG_B, PERSON_A, ROLE_OF_B],
    ),
  )) as Array<{ id: string }>;
  const countInvitation = async () =>
    ((await uow.query(`SELECT count(*)::int AS n FROM organization_invitations WHERE id = $1`, [invitationId])) as Array<{ n: number }>)[0].n;
  check(
    'invitaciones: el destinatario la ve desde la empresa en la que actúa',
    (await asRequest(ORG_A, PERSON_A, () => invitationsService.listReceived(PERSON_A))).some((i) => i.id === invitationId),
    true,
  );
  check('invitaciones: la empresa en la que actúa no la ve', await asTenant(ORG_A, countInvitation), 0);
  check('invitaciones: otra persona no la ve', await asRequest(ORG_A, PERSON_B, countInvitation), 0);
  const rewritten = await asRequest(ORG_A, PERSON_A, () =>
    uow.query(`UPDATE organization_invitations SET role_id = NULL WHERE id = $1`, [invitationId]).then((r: [unknown[], number]) => r[1]),
  );
  check('invitaciones: el destinatario no la reescribe', rewritten, 0);
  await asRequest(ORG_A, PERSON_A, () => invitationsService.decline(invitationId, PERSON_A));
  const [{ status: answered }] = (await asTenant(ORG_B, () =>
    uow.query(`SELECT status FROM organization_invitations WHERE id = $1`, [invitationId]),
  )) as Array<{ status: string }>;
  check('invitaciones: su rechazo llega a la empresa que invitó', answered, 'DECLINED');

  // 19. Las aceptaciones legales (AUDIT-008): el alta las escribe, con la función real, en una
  // transacción que actúa como la empresa creada. Su persona las ve desde otra empresa; esa otra
  // empresa no; y nadie de la aplicación las reescribe. Una edición propia de esta ejecución las
  // distingue de las de ejecuciones anteriores, que la aplicación no puede borrar.
  const edition = `rls-${Date.now()}`;
  await asTenant(ORG_A, () =>
    uow.transaction((manager) =>
      recordSignupConsent(
        manager,
        { termsVersion: edition, privacyVersion: edition, termsAcceptedAt: new Date(), termsAcceptedIp: null, termsAcceptedUserAgent: 'verify:rls-runtime' },
        PERSON_A,
        ORG_A,
      ),
    ),
  );
  const countAcceptances = async () =>
    ((await uow.query(`SELECT count(*)::int AS n FROM legal_acceptances WHERE user_id = $1 AND version = $2`, [PERSON_A, edition])) as Array<{ n: number }>)[0].n;
  check('aceptaciones legales: su persona las ve desde otra empresa', await asRequest(ORG_B, PERSON_A, countAcceptances), 2);
  check('aceptaciones legales: otra empresa no las ve', await asTenant(ORG_B, countAcceptances), 0);
  const rewrite = await asRequest(ORG_A, PERSON_A, () =>
    uow.query(`UPDATE legal_acceptances SET ip_address = '198.51.100.1' WHERE user_id = $1`, [PERSON_A]).then(
      () => 'reescrita',
      (error: { code?: string }) => error.code,
    ),
  );
  check('aceptaciones legales: nadie de la aplicación las reescribe', rewrite, '42501');

  // 20. Los roles y sus asignaciones (AUDIT-008): el cargador real de la autenticación, fuera de
  // toda unidad de trabajo como lo llama el guard del JWT, lee los roles de la persona en todas sus
  // empresas; el servicio real de roles de una empresa no ve los de otra aunque los pida por su
  // empresa; y una empresa no da un rol de otra.
  check(
    'roles: la autenticación lee los de la persona en todas sus empresas',
    (forAuth?.roles ?? []).map((role) => role.id).filter((id) => id === ROLE_OF_A || id === ROLE_OF_B).sort(),
    [ROLE_OF_A, ROLE_OF_B].sort(),
  );
  const rolesService = app.get(RolesService);
  const listedBy = (acting: string, asked: string) =>
    asTenant(acting, async () => (await rolesService.findAllByOrg(asked)).map((role) => role.id));
  check('roles: la empresa lista los suyos', (await listedBy(ORG_A, ORG_A)).includes(ROLE_OF_A), true);
  check('roles: la empresa no lista los de otra aunque los pida', await listedBy(ORG_A, ORG_B), []);
  const givenElsewhere = await asTenant(ORG_A, () =>
    uow
      .query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [PERSON_B, ROLE_OF_B])
      .then(
        () => 'aceptada',
        (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazada' : error.message),
      ),
  );
  check('roles: una empresa no da un rol de otra', givenElsewhere, 'rechazada');

  // 21. Las passkeys (AUDIT-008): son de su persona. El servicio real las lista, renombra y retira
  // solo para ella; otra persona, aun de la misma plataforma, no las alcanza ni por su id. Antes del
  // inicio de sesión, sin nadie, solo `passkey_for_sign_in` encuentra la credencial que presentó el
  // autenticador, y ninguna lectura directa ve alguna.
  const webauthn = app.get(WebAuthnService);
  const keysOf = (acting: string, person: string) =>
    asRequest(acting, person, async () => (await webauthn.listCredentials(person)).map((key) => key.name));
  check('passkeys: su persona las lista', await keysOf(ORG_A, PERSON_A), ['Llave de A']);
  check('passkeys: otra persona no ve ninguna', await keysOf(ORG_B, PERSON_B), []);
  const [{ id: keyOfA }] = (await asRequest(ORG_A, PERSON_A, async () => webauthn.listCredentials(PERSON_A))) as Array<{ id: string }>;
  const notFound = (error: { messageKey?: string }) => error.messageKey ?? String(error);
  check(
    'passkeys: otra persona no la renombra por su id',
    await asRequest(ORG_B, PERSON_B, () => webauthn.renameCredential(PERSON_B, keyOfA, 'mía').then(() => 'renombrada', notFound)),
    'auth.passkey_not_found',
  );
  check(
    'passkeys: otra persona no la retira por su id',
    await asRequest(ORG_B, PERSON_B, () => webauthn.deleteCredential(PERSON_B, keyOfA).then(() => 'retirada', notFound)),
    'auth.passkey_not_found',
  );
  const signIn = (await uow.query(`SELECT user_id, counter FROM passkey_for_sign_in($1)`, ['cred-rls-a'])) as Array<{
    user_id: string;
    counter: number;
  }>;
  check('passkeys: antes de iniciar sesión, la función encuentra la credencial presentada', signIn, [{ user_id: PERSON_A, counter: 0 }]);
  check(
    'passkeys: antes de iniciar sesión, ninguna lectura directa ve alguna',
    ((await uow.query(`SELECT count(*)::int AS n FROM passkeys`)) as Array<{ n: number }>)[0].n,
    0,
  );
  check(
    'passkeys: su persona la renombra',
    (await asRequest(ORG_A, PERSON_A, () => webauthn.renameCredential(PERSON_A, keyOfA, 'Llave de A'))).name,
    'Llave de A',
  );

  // 22. Los códigos de un solo uso (AUDIT-008): la aplicación no los alcanza sino por sus
  // funciones, y el intento lo cuenta la base de datos. Con el servicio real del alta, doce intentos
  // simultáneos con un código erróneo: solo se evalúan cinco, el límite. Antes se evaluaban todos.
  const codeStore = app.get(VerificationCodeStore);
  const mfa = app.get(MfaOrchestratorService);
  const signUp = `rls-runtime-${Date.now()}@example.com`;
  const expiresAt = new Date(Date.now() + 5 * 60_000);
  await codeStore.issue(VerificationType.EMAIL_VERIFY, { target: signUp }, await argon2.hash('246810'), { expiresAt });
  // Sin permiso alguno sobre la tabla (RetirePreviousVersionSessions1790202200000): la lectura se rechaza.
  check(
    'códigos: ninguna lectura directa los alcanza',
    await asRequest(ORG_A, PERSON_A, () =>
      uow
        .query(`SELECT count(*)::int AS n FROM verification_codes WHERE target = $1`, [signUp])
        .then((rows: Array<{ n: number }>) => rows[0].n, (error: { code?: string }) => (error.code === '42501' ? 'rechazado' : String(error))),
    ),
    'rechazado',
  );
  const guesses = await Promise.all(
    Array.from({ length: 12 }, () =>
      mfa.verifyPublicCode(signUp, VerificationType.EMAIL_VERIFY, '000000').then(
        () => 'aceptado',
        (error: { messageKey?: string }) => error.messageKey ?? String(error),
      ),
    ),
  );
  check(
    'códigos: de doce intentos simultáneos, se evalúan solo los cinco del límite',
    guesses.filter((outcome) => outcome === 'auth.invalid_verification_code').length,
    VerificationCodeStore.MAX_ATTEMPTS,
  );
  await codeStore.issue(VerificationType.EMAIL_VERIFY, { target: signUp }, await argon2.hash('135791'), { expiresAt });
  check(
    'códigos: el código correcto verifica una sola vez',
    [
      await mfa.verifyPublicCode(signUp, VerificationType.EMAIL_VERIFY, '135791').then((r) => r.messageKey, (e) => e.messageKey),
      await mfa.verifyPublicCode(signUp, VerificationType.EMAIL_VERIFY, '135791').then((r) => r.messageKey, (e) => e.messageKey),
    ],
    ['auth.verified_successfully', 'auth.no_verification_code_found_or_expired'],
  );

  // 23. Las sesiones (AUDIT-008): son de su persona. El inicio de sesión real, llamado fuera de toda
  // unidad de trabajo como lo llama el controlador, escribe la sesión como la persona; la lista la lee
  // como ella; una empresa no ve las de nadie; la de la que no es miembro no las cierra; si una sesión
  // terminó se pregunta antes de autenticar, sí o no.
  const tokens = app.get(TokenService);
  const sessions = app.get(SessionService);
  const revocation = app.get(SessionRevocationService);
  const signedIn = await tokens.generateAuthResponse((await users.findUserByIdForAuth(PERSON_A))!, {}, '203.0.113.9', 'rls-runtime');
  check(
    'sesiones: la lista de la persona incluye la que abrió',
    (await sessions.getUserSessions(PERSON_A)).some((session) => session.id === signedIn.sessionId),
    true,
  );
  check(
    'sesiones: otra persona, en su empresa, no las ve',
    await asRequest(ORG_B, PERSON_B, async () =>
      ((await uow.query(`SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1`, [PERSON_A])) as Array<{ n: number }>)[0].n,
    ),
    0,
  );
  check(
    'sesiones: la empresa de la persona, sin persona, no las ve',
    await asTenant(ORG_A, async () =>
      ((await uow.query(`SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1`, [PERSON_A])) as Array<{ n: number }>)[0].n,
    ),
    0,
  );
  const isOver = async () =>
    ((await uow.query(`SELECT refresh_session_is_revoked($1) AS revoked`, [signedIn.sessionId])) as Array<{ revoked: boolean }>)[0].revoked;
  check('sesiones: antes de autenticar, la sesión abierta sigue viva', await isOver(), false);
  check(
    'sesiones: una empresa de la que no es miembro no las cierra',
    await asTenant(ORG_B, () =>
      revocation.terminateAllSessions(PERSON_A).then(
        () => 'cerradas',
        (error: Error & { code?: string }) => (error.code === '42501' && /ended by that person/.test(error.message) ? 'rechazado' : error.message),
      ),
    ),
    'rechazado',
  );
  check('sesiones: tras el rechazo, sigue viva', await isOver(), false);
  await asTenant(ORG_A, () => revocation.terminateAllSessions(PERSON_A));
  check('sesiones: su empresa las cierra, y la sesión ha terminado', await isOver(), true);

  // 24. El consentimiento de un agente MCP (AUDIT-008): la persona lo da en su empresa y solo ella lo
  // ve; el agente lo canjea sin nadie autenticado, una sola vez, por la función acotada.
  const mcp = app.get(McpOAuthService);
  const agentRedirect = 'https://agent.rls-runtime.test/cb';
  const verifier = 'r'.repeat(64);
  const { client_id: agent } = await mcp.register({ client_name: 'rls-runtime', redirect_uris: [agentRedirect] });
  const agentCode = await asRequest(ORG_A, PERSON_A, () =>
    mcp.issueCode(
      {
        response_type: 'code',
        client_id: agent,
        redirect_uri: agentRedirect,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      },
      PERSON_A,
      ORG_A,
    ),
  );
  const consents = () =>
    uow.query(`SELECT count(*)::int AS n FROM mcp_oauth_codes WHERE client_id = $1`, [agent]).then((r: Array<{ n: number }>) => r[0].n);
  check('agentes: la persona ve su consentimiento en su empresa', await asRequest(ORG_A, PERSON_A, consents), 1);
  check('agentes: otra persona, en su empresa, no lo ve', await asRequest(ORG_B, PERSON_B, consents), 0);
  check('agentes: la empresa sin persona no lo ve', await asTenant(ORG_A, consents), 0);
  const redeem = () =>
    mcp
      .token({ grant_type: 'authorization_code', code: agentCode, client_id: agent, redirect_uri: agentRedirect, code_verifier: verifier })
      .then(
        (tokens) => tokens.token_type,
        (error: { error?: string }) => error.error ?? String(error),
      );
  check('agentes: el código se canjea una vez, sin nadie autenticado', [await redeem(), await redeem()], ['Bearer', 'invalid_grant']);
  // Sus tokens: se resuelven sin nadie autenticado, solo la persona los ve, y revocar uno termina la
  // autorización entera.
  const secondCode = await asRequest(ORG_A, PERSON_A, () =>
    mcp.issueCode(
      {
        response_type: 'code',
        client_id: agent,
        redirect_uri: agentRedirect,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      },
      PERSON_A,
      ORG_A,
    ),
  );
  const agentTokens = await mcp.token({ grant_type: 'authorization_code', code: secondCode, client_id: agent, redirect_uri: agentRedirect, code_verifier: verifier });
  check('agentes: el token de acceso se resuelve sin nadie autenticado', (await mcp.resolve(agentTokens.access_token))?.userId, PERSON_A);
  const agentTokenRows = () =>
    uow.query(`SELECT count(*)::int AS n FROM mcp_oauth_tokens WHERE client_id = $1`, [agent]).then((r: Array<{ n: number }>) => r[0].n);
  check('agentes: otra persona, en su empresa, no ve sus tokens', await asRequest(ORG_B, PERSON_B, agentTokenRows), 0);
  check('agentes: la empresa sin persona no ve sus tokens', await asTenant(ORG_A, agentTokenRows), 0);
  await mcp.revoke(agentTokens.refresh_token);
  check('agentes: revocar el de refresco termina también el de acceso', await mcp.resolve(agentTokens.access_token), null);

  // 25. Las credenciales (AUDIT-008): son de su persona. El login real lee el hash por su función,
  // sin nadie autenticado; un intento fallido se cuenta igual; la persona las ve y las limpia; otra
  // persona y una empresa no ven las de nadie; un enlace para restablecer lo escribe la propia
  // persona, o la empresa que es su casa, y ninguna otra.
  const credentialStore = app.get(CredentialStore);
  const analysis = app.get(SecurityAnalysisService);
  const credentialRows = () =>
    uow.query(`SELECT count(*)::int AS n FROM user_security WHERE user_id = $1`, [PERSON_A]).then((r: Array<{ n: number }>) => r[0].n);
  check('credenciales: la persona ve las suyas', await asRequest(ORG_A, PERSON_A, credentialRows), 1);
  check('credenciales: otra persona, en su empresa, no las ve', await asRequest(ORG_B, PERSON_B, credentialRows), 0);
  check('credenciales: la empresa de la persona, sin persona, no las ve', await asTenant(ORG_A, credentialRows), 0);
  check('credenciales: sin nadie autenticado, no se ven', await credentialRows(), 0);
  // Su dirección, leída como ella: su fila es suya (sección 26).
  const [{ email: emailOfA }] = (await asRequest(ORG_A, PERSON_A, () => uow.query(`SELECT email FROM users WHERE id = $1`, [PERSON_A]))) as Array<{
    email: string;
  }>;
  const candidate = await users.findCredentialsForSignIn(emailOfA);
  check('credenciales: el login real encuentra a la persona y su credencial, sin nadie autenticado', [candidate?.id, candidate !== null && 'credential' in candidate], [PERSON_A, true]);
  const attempts = () =>
    asRequest(ORG_A, PERSON_A, () =>
      uow.query(`SELECT failed_login_attempts AS n FROM user_security WHERE user_id = $1`, [PERSON_A]).then((r: Array<{ n: number }>) => r[0].n),
    );
  await analysis.resetLoginAttempts({ id: PERSON_A } as never);
  await analysis.handleFailedLoginAttempt(PERSON_A);
  check('credenciales: un intento fallido se cuenta sin nadie autenticado', await attempts(), 1);
  await analysis.resetLoginAttempts({ id: PERSON_A } as never);
  check('credenciales: la persona limpia el contador como ella', await attempts(), 0);
  const resetLink = createHash('sha256').update(`rls-runtime-reset-${Date.now()}`).digest('hex');
  check(
    'credenciales: una empresa que no es su casa no le envía un enlace para restablecer',
    await asRequest(ORG_B, PERSON_B, () =>
      credentialStore.issuePasswordReset(PERSON_A, resetLink, 900).then(
        () => 'enviado',
        (error: Error & { code?: string }) => (error.code === '42501' && /only to a person whose home it is/.test(error.message) ? 'rechazado' : error.message),
      ),
    ),
    'rechazado',
  );
  check('credenciales: la persona pide su enlace', await asRequest(ORG_B, PERSON_A, () => credentialStore.issuePasswordReset(PERSON_A, resetLink, 900)), true);
  check('credenciales: el enlace se reconoce sin nadie autenticado', await credentialStore.passwordResetHolder(resetLink), PERSON_A);
  await asRequest(ORG_A, PERSON_A, () =>
    uow.query(`UPDATE user_security SET password_reset_token = NULL, password_reset_expires = NULL WHERE user_id = $1`, [PERSON_A]),
  );

  // 26. Las personas (AUDIT-008, `UserRowSecurity1790201900000`). Sin nadie autenticado no se ve a
  // nadie, y la dirección se resuelve por su función; la persona ve su fila; una empresa ve a su
  // gente y a nadie más, y no cambia a quien no es de su casa; la empresa de origen solo cambia
  // cuando la persona se va; los nombres de su gente, pasada y presente, por su función.
  const personRows = (id: string) =>
    () => uow.query(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [id]).then((r: Array<{ n: number }>) => r[0].n);
  check('personas: sin nadie autenticado, no se ve a nadie', await uow.query(`SELECT count(*)::int AS n FROM users`).then((r: Array<{ n: number }>) => r[0].n), 0);
  check('personas: la persona ve su fila', await asRequest(ORG_B, PERSON_A, personRows(PERSON_A)), 1);
  check('personas: su empresa la ve', await asTenant(ORG_A, personRows(PERSON_A)), 1);
  check('personas: otra empresa no la ve', await asTenant(ORG_B, personRows(PERSON_A)), 0);
  check(
    'personas: otra empresa no la renombra',
    await asTenant(ORG_B, () =>
      uow.transaction(async (manager) => {
        const [, changed] = (await manager.query(`UPDATE users SET "lastName" = "lastName" WHERE id = $1`, [PERSON_A])) as [unknown, number];
        return changed;
      }),
    ),
    0,
  );
  check(
    'personas: nadie cambia su empresa de origen escribiendo la fila',
    await asRequest(ORG_A, PERSON_A, () =>
      uow.query(`UPDATE users SET organization_id = $2 WHERE id = $1`, [PERSON_A, ORG_B]).then(
        () => 'cambiada',
        (error: Error & { code?: string }) => (error.code === '42501' && /moves only when they leave it/.test(error.message) ? 'rechazado' : error.message),
      ),
    ),
    'rechazado',
  );
  check(
    'personas: la dirección se resuelve sin nadie autenticado, y solo lo que un correo necesita',
    Object.keys((await uow.query(`SELECT * FROM public.user_mail_recipient($1)`, [emailOfA]))[0] ?? {}).sort(),
    ['email', 'first_name', 'id', 'preferred_language'],
  );
  const namesSeen = (org: string) =>
    asTenant(org, () =>
      uow
        .query(`SELECT id FROM public.organization_people_names($1::uuid[])`, [[PERSON_A, PERSON_B]])
        .then((rows: Array<{ id: string }>) => rows.map((row) => row.id).sort()),
    );
  check('personas: una empresa nombra a su gente y a nadie más', await namesSeen(ORG_A), [PERSON_A]);
  check(
    'personas: sin empresa no se nombra a nadie',
    await uow.query(`SELECT * FROM public.organization_people_names($1::uuid[])`, [[PERSON_A]]).then(
      () => 'nombrados',
      (error: Error & { code?: string }) => (error.code === '42501' && /none is claimed/.test(error.message) ? 'rechazado' : error.message),
    ),
    'rechazado',
  );

  // 27. La lista de espera de los mercados sin producto (AUDIT-008,
  // `MarketWaitlistRowSecurity1790202000000`). El servicio real apunta al visitante sin nadie
  // autenticado, por su función; nadie de dentro la lee, la escribe ni la borra directamente. Un
  // visitante fijo en un país que no existe: volver a apuntarlo renueva su fila, no añade otra.
  const legal = app.get(LegalService);
  const waitlistRefusal = (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazado' : error.message);
  check(
    'lista de espera: el servicio real apunta a un visitante sin nadie autenticado',
    await legal.joinWaitlist({ email: 'rls-runtime-waitlist@example.test', countryCode: 'zz', language: 'es' }, '192.0.2.1').then(() => 'apuntado', waitlistRefusal),
    'apuntado',
  );
  const waitlistRows = () => uow.query(`SELECT count(*)::int AS n FROM market_waitlist`).then((r: Array<{ n: number }>) => r[0].n, waitlistRefusal);
  check('lista de espera: sin nadie autenticado no se lee', await waitlistRows(), 'rechazado');
  check('lista de espera: una empresa no la lee', await asTenant(ORG_A, waitlistRows), 'rechazado');
  check(
    'lista de espera: nadie la escribe directamente',
    await uow.query(`INSERT INTO market_waitlist (email, country_code) VALUES ('rls-runtime-intruso@example.test', 'ZZ')`).then(() => 'escrita', waitlistRefusal),
    'rechazado',
  );
  check(
    'lista de espera: nadie la borra',
    await uow.query(`DELETE FROM market_waitlist`).then(() => 'borrada', waitlistRefusal),
    'rechazado',
  );

  // 28. Las altas en curso (AUDIT-008, `PendingRegistrationRowSecurity1790202100000`). El almacén
  // real abre un alta sin nadie autenticado, anota su checkout y la completa dentro de una
  // transacción; nadie la lee, la escribe ni la borra directamente, y el barrido horario real corre
  // por su función.
  const signups = app.get(PendingRegistrationStore);
  const signupRefusal = (error: Error & { code?: string }) => (error.code === '42501' ? 'rechazado' : error.message);
  const opened = await signups.open(
    {
      email: 'rls-runtime-signup@example.test', firstName: 'Alta', lastName: 'Runtime', phone: null, phoneVerified: false,
      passwordHash: 'rls-runtime', organizationName: 'Alta Runtime', taxId: null, taxpayerKind: null, fiscalProfile: null,
      fiscalRegionId: null, industry: null, companySize: null, address: null, city: null, state: null, postalCode: null,
      countryCode: null, planSlug: 'starter', termsVersion: null, privacyVersion: null, termsAcceptedAt: null,
      termsAcceptedIp: null, termsAcceptedUserAgent: null,
    },
    3_600_000,
  );
  check('altas: el almacén real abre un alta sin nadie autenticado', typeof opened.id, 'string');
  check(
    'altas: anota el checkout del alta que espera su pago',
    await signups.attachCheckout(opened.id, 'cs_rls_runtime').then(() => 'anotado', signupRefusal),
    'anotado',
  );
  const signupRows = () => uow.query(`SELECT count(*)::int AS n FROM pending_registrations`).then((r: Array<{ n: number }>) => r[0].n, signupRefusal);
  check('altas: sin nadie autenticado no se lee ninguna', await signupRows(), 'rechazado');
  check('altas: una empresa no lee ninguna', await asTenant(ORG_A, signupRows), 'rechazado');
  check(
    'altas: nadie la escribe directamente',
    await uow
      .query(
        `INSERT INTO pending_registrations (email, "firstName", "lastName", password_hash, organization_name, plan_slug, expires_at)
         VALUES ('rls-runtime-intrusa@example.test', 'I', 'I', 'h', 'I', 'starter', now() + interval '1 hour')`,
      )
      .then(() => 'escrita', signupRefusal),
    'rechazado',
  );
  check(
    'altas: nadie la borra directamente',
    await uow.query(`DELETE FROM pending_registrations WHERE id = $1`, [opened.id]).then((r: [unknown, number]) => r[1], signupRefusal),
    'rechazado',
  );
  check(
    'altas: se completa dentro de la transacción que la reclama, una sola vez',
    await uow.transaction(async (manager) => {
      const claimed = await signups.claim(manager, opened.id);
      await signups.complete(manager, opened.id, ORG_A);
      return claimed?.status;
    }),
    'pending',
  );
  check(
    'altas: reclamarla fuera de una transacción se rechaza',
    await signups.claim(uow.manager, opened.id).then(() => 'reclamada', (error: Error) => error.message),
    'A pending registration is claimed inside the transaction that materialises it.',
  );
  check(
    'altas: el barrido horario real corre por su función',
    await app.get(PendingRegistrationCleanupService).purgeExpired().then(() => 'barrido', signupRefusal),
    'barrido',
  );

    // Clean up under each tenant's own policy.
  for (const org of [ORG_A, ORG_B]) {
    await asTenant(org, async () => {
      await repo.delete({ organizationId: org });
      await domains.delete({ organizationId: org, domain: ssoDomain });
      await idps.delete({ organizationId: org, name: 'IdP de A' });
    });
  }

  await app.close();
  console.log(
    failures === 0
      ? '\n✓ Aislamiento verificado a través de la aplicación, no solo de la base.\n'
      : `\n✗ ${failures} comprobaciones fallaron.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
