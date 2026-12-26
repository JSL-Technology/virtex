/**
 * The server serves a company only what the control plane says, over the real API
 * (docs/arquitectura/02 §8 M5, 15; ADR-0025; entrega 1.4c):
 * - the products it works under, in service;
 * - for as long as its tenant and its customer are active.
 *
 * The application is booted as `main.ts` boots it. A company is provisioned by the paid signup
 * path, with the suite (`erp`) in service, and its owner signs in. Then:
 *
 *  1. with the suite in service, a route of each module answers, and the session and the launcher
 *     say the company works under the suite;
 *  2. with Retail as its only product, in service: the routes of the modules Retail runs on answer,
 *     and the others (payroll, AI) answer 403 naming the product they need;
 *  3. with Retail lapsed, its routes answer 403 for the subscription, and billing stays open
 *     (`@AllowInactiveSubscription`);
 *  4. back to the suite, payroll answers again;
 *  5. with its tenant suspended by an operator:
 *     - its routes answer 403 with the reason, and so does billing (paying does not lift a
 *       suspension);
 *     - the session still answers and says why;
 *     - the list of the person's companies still answers;
 *  6. with its tenant frozen to move, 503 with `Retry-After`;
 *  7. with its customer suspended, 403 for the customer;
 *  8. once the operator lifts it all, the company is served again.
 *
 * Products are written to the control plane as `SubscriptionsService` writes them. Every change is
 * invalidated as every committed billing change invalidates it (`SaasService.clearOrganizationCache`).
 *
 * The state of a tenant or a customer is the operator's to change, never the application's: the
 * application role may only read it (`GRANT SELECT`). Run as that role, this verifier proves it
 * cannot change it, and it acts as the operator through `CONTROL_PLANE_OPERATOR_USERNAME` /
 * `CONTROL_PLANE_OPERATOR_PASSWORD`. Run as the owner, it is its own operator.
 *
 *     npm run verify:control-plane-access                                 (as the owner)
 *     DB_USERNAME=virtex_app DB_PASSWORD=… \
 *       CONTROL_PLANE_OPERATOR_USERNAME=postgres CONTROL_PLANE_OPERATOR_PASSWORD=… \
 *       npm run verify:control-plane-access
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { sessionStartupOptions } from '../../apps/backend/api/src/app/common/database/session-declarations';
import { bootApplication, qaCompanySession, type QaCall } from './support/qa-company-session';
import { SaasService } from '../../apps/backend/api/src/app/saas/saas.service';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
}

/** The routes, one per module, the probe asks for. */
const ROUTES = {
  identidad: '/api/v1/catalog/products',
  contabilidad: '/api/v1/chart-of-accounts',
  ventas: '/api/v1/customer-groups',
  rrhh: '/api/v1/hcm/employees',
  inteligencia: '/api/v1/ai/status',
  billing: '/api/v1/payment/overview',
} as const;

/** The routes about the person rather than the company: they answer whatever state the company is in. */
const PERSONAL = { session: '/api/v1/auth/session', memberships: '/api/v1/organizations/memberships' } as const;

/** A connection as the control plane's operator: the owner itself, or the role named in the environment. */
async function operatorConnection(app: DataSource): Promise<{ db: DataSource; own: boolean }> {
  const username = process.env['CONTROL_PLANE_OPERATOR_USERNAME'];
  if (!username) return { db: app, own: false };
  const options = app.options as { host?: string; port?: number; database?: string };
  const db = new DataSource({
    type: 'postgres',
    host: options.host,
    port: options.port,
    database: options.database,
    username,
    password: process.env['CONTROL_PLANE_OPERATOR_PASSWORD'] || undefined,
    extra: { options: sessionStartupOptions() },
  });
  return { db: await db.initialize(), own: true };
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const saas = app.get(SaasService, { strict: false });
  const operator = await operatorConnection(ds);
  try {
    const qa = await qaCompanySession(app, 'productos');
    check('la propietaria inicia sesión', qa.signedIn);
    const company = qa.organizationId;
    const call: QaCall = qa.call;

    const status = async (route: string) => (await call('GET', route)).statusCode;
    const refusal = async (route: string) => {
      const response = await call('GET', route);
      const body = response.statusCode >= 400 ? response.json<{ messageKey?: string; params?: Record<string, unknown> }>() : {};
      return { status: response.statusCode, key: body.messageKey, params: body.params, retryAfter: response.headers['retry-after'] };
    };
    const session = async () =>
      (await call('GET', PERSONAL.session)).json<{
        user?: { organization?: { products?: Array<{ code: string; inService: boolean }>; availability?: { available: boolean; reason?: string } } };
      }>();
    const offered = async () => (await call('GET', ROUTES.identidad)).json<Array<{ code: string; inService: boolean }>>();

    /** Writes what the company works under, in the control plane, and invalidates like a webhook. */
    const worksUnder = async (product: 'erp' | 'retail', state: string | null) => {
      if (state === null) {
        await ds.query(`DELETE FROM "control_plane"."product_enablements" WHERE "legal_entity_id" = $1 AND "product_code" = $2`, [company, product]);
      } else {
        const [current] = await ds.query(
          `SELECT "subscription_id" FROM "control_plane"."product_enablements" WHERE "legal_entity_id" = $1 AND "product_code" = $2`,
          [company, product],
        );
        if (current) {
          await ds.query(`UPDATE "control_plane"."subscriptions" SET "status" = $2 WHERE "id" = $1`, [current.subscription_id, state]);
        } else {
          const [created] = await ds.query(
            `INSERT INTO "control_plane"."subscriptions" ("subscriber_organization_id", "product_code", "status")
             SELECT t."subscriber_organization_id", $2, $3 FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1
             RETURNING "id"`,
            [company, product, state],
          );
          await ds.query(`INSERT INTO "control_plane"."product_enablements" ("legal_entity_id", "product_code", "subscription_id") VALUES ($1, $2, $3)`, [
            company,
            product,
            created.id,
          ]);
        }
      }
      await saas.clearOrganizationCache(company);
    };

    // ── 1. The suite in service ─────────────────────────────────────────────────────────────
    for (const [module, route] of Object.entries(ROUTES)) {
      const code = await status(route);
      check(`con la suite: ${module} (${route}) responde`, code === 200, `respondió ${code}`);
    }
    const withSuite = (await session()).user?.organization;
    check(
      'con la suite: la sesión dice que trabaja con la suite, en servicio, y que la empresa está disponible',
      JSON.stringify(withSuite?.products) === JSON.stringify([{ code: 'erp', inService: true }]) &&
        JSON.stringify(withSuite?.availability) === JSON.stringify({ available: true }),
      JSON.stringify(withSuite),
    );
    check('con la suite: el lanzador ofrece la suite', JSON.stringify((await offered()).map((p) => p.code)) === '["erp"]');

    // ── 2. Retail alone, in service ─────────────────────────────────────────────────────────
    await worksUnder('erp', null);
    await worksUnder('retail', 'active');
    for (const module of ['identidad', 'contabilidad', 'ventas'] as const) {
      const code = await status(ROUTES[module]);
      check(`solo con Retail: ${module} responde, Retail corre sobre él`, code === 200, `respondió ${code}`);
    }
    for (const module of ['rrhh', 'inteligencia'] as const) {
      const answer = await refusal(ROUTES[module]);
      check(
        `solo con Retail: ${module} responde 403 «producto no habilitado», nombrando la suite`,
        answer.status === 403 && answer.key === 'saas.product_not_enabled' && answer.params?.['product'] === 'catalog.products.erp.name',
        JSON.stringify(answer),
      );
    }
    check(
      'solo con Retail: la sesión dice Retail, en servicio',
      JSON.stringify((await session()).user?.organization?.products) === JSON.stringify([{ code: 'retail', inService: true }]),
    );
    check('solo con Retail: el lanzador no lo ofrece, porque esta celda no despliega Retail', (await offered()).length === 0);

    // ── 3. Retail lapsed ────────────────────────────────────────────────────────────────────
    await worksUnder('retail', 'canceled');
    const lapsed = await refusal(ROUTES.ventas);
    check(
      'con Retail vencido: sus rutas responden 403 por la suscripción',
      lapsed.status === 403 && lapsed.key === 'saas.subscription_suspended',
      JSON.stringify(lapsed),
    );
    const billing = await status(ROUTES.billing);
    check('con Retail vencido: facturación sigue abierta, para regularizar', billing === 200, `respondió ${billing}`);
    check(
      'con Retail vencido: la sesión lo dice fuera de servicio',
      JSON.stringify((await session()).user?.organization?.products) === JSON.stringify([{ code: 'retail', inService: false }]),
    );

    // ── 4. Back to the suite ────────────────────────────────────────────────────────────────
    await worksUnder('retail', null);
    await worksUnder('erp', 'active');
    const back = await status(ROUTES.rrhh);
    check('de vuelta con la suite: nómina responde otra vez', back === 200, `respondió ${back}`);

    // ── 5–8. Where the control plane places it ──────────────────────────────────────────────
    const [{ role, owns }] = await ds.query(
      `SELECT current_user AS "role", has_table_privilege(current_user, '"control_plane"."tenants"', 'UPDATE') AS "owns"`,
    );
    const [placement] = await ds.query(
      `SELECT t."id" AS "tenantId", t."subscriber_organization_id" AS "customerId"
         FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
      [company],
    );
    if (!owns) {
      // Connected as the application: it may read a tenant's state and never change it.
      const attempt = await ds
        .query(`UPDATE "control_plane"."tenants" SET "status" = 'ACTIVE' WHERE "id" = $1`, [placement.tenantId])
        .then(() => null, (error: { code?: string }) => error.code ?? 'error');
      check(`como ${role}: la aplicación no puede cambiar el estado de un tenant (permiso denegado)`, attempt === '42501', `resultado: ${attempt}`);
    }
    if (!owns && !operator.own) {
      // As the application with no operator, nobody here may change the state the scenarios need.
      check('hay un operador del plano de control para cambiar el estado del tenant', false, 'define CONTROL_PLANE_OPERATOR_USERNAME/PASSWORD');
    } else {
      const setTenant = async (state: string) => {
        await operator.db.query(`UPDATE "control_plane"."tenants" SET "status" = $2 WHERE "id" = $1`, [placement.tenantId, state]);
        await saas.clearOrganizationCache(company);
      };
      const setCustomer = async (state: string) => {
        await operator.db.query(`UPDATE "control_plane"."subscriber_organizations" SET "status" = $2 WHERE "id" = $1`, [placement.customerId, state]);
        await saas.clearOrganizationCache(company);
      };
      try {
        await setTenant('SUSPENDED');
        const suspended = await refusal(ROUTES.contabilidad);
        check(
          'con el tenant suspendido: sus rutas responden 403 con el motivo',
          suspended.status === 403 && suspended.key === 'organizations.unavailable.tenant_suspended',
          JSON.stringify(suspended),
        );
        const suspendedBilling = await refusal(ROUTES.billing);
        check(
          'con el tenant suspendido: facturación también, porque pagar no levanta una suspensión',
          suspendedBilling.status === 403 && suspendedBilling.key === 'organizations.unavailable.tenant_suspended',
          JSON.stringify(suspendedBilling),
        );
        const why = (await session()).user?.organization?.availability;
        check(
          'con el tenant suspendido: la sesión responde y dice por qué',
          JSON.stringify(why) === JSON.stringify({ available: false, reason: 'tenant_suspended' }),
          JSON.stringify(why),
        );
        const memberships = await status(PERSONAL.memberships);
        check('con el tenant suspendido: la lista de empresas de la persona responde, para cambiar a otra', memberships === 200, `respondió ${memberships}`);

        await setTenant('MOVING');
        const moving = await refusal(ROUTES.contabilidad);
        check(
          'con el tenant en mudanza: 503 con Retry-After, porque una escritura se perdería',
          moving.status === 503 && moving.key === 'organizations.unavailable.tenant_moving' && String(moving.retryAfter) === '60',
          JSON.stringify(moving),
        );

        await setTenant('ACTIVE');
        await setCustomer('SUSPENDED');
        const customer = await refusal(ROUTES.contabilidad);
        check(
          'con el cliente suspendido: 403 por el cliente, aunque su tenant esté activo',
          customer.status === 403 && customer.key === 'organizations.unavailable.organization_suspended',
          JSON.stringify(customer),
        );
      } finally {
        await setTenant('ACTIVE');
        await setCustomer('ACTIVE');
      }
      const restored = await status(ROUTES.contabilidad);
      check('levantado todo: la empresa se sirve otra vez', restored === 200, `respondió ${restored}`);
    }
  } finally {
    if (operator.own) await operator.db.destroy();
    await app.close();
  }

  console.log(
    failures === 0
      ? '\n✓ El servidor sirve a cada empresa lo que el plano de control dice: sus productos en servicio, y solo mientras su tenant y su cliente están activos.\n'
      : `\n✗ ${failures} comprobaciones fallaron.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
